package com.toniheredia.openhealth.health

import android.content.Intent
import android.net.Uri
import androidx.activity.result.ActivityResult
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.HealthConnectFeatures
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.BloodPressureRecord
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ElevationGainedRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.TotalCaloriesBurnedRecord
import androidx.health.connect.client.records.BodyFatRecord
import androidx.health.connect.client.records.BodyWaterMassRecord
import androidx.health.connect.client.records.BoneMassRecord
import androidx.health.connect.client.records.HeartRateVariabilityRmssdRecord
import androidx.health.connect.client.records.LeanBodyMassRecord
import androidx.health.connect.client.records.OxygenSaturationRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.records.metadata.DataOrigin
import androidx.health.connect.client.records.metadata.Device
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.aggregate.AggregateMetric
import androidx.health.connect.client.request.AggregateGroupByDurationRequest
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import androidx.health.connect.client.units.Mass
import androidx.health.connect.client.units.Percentage
import androidx.health.connect.client.units.Pressure
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.Period
import java.time.ZoneId
import kotlin.reflect.KClass

/**
 * Health Connect, Android's health store. In: the body readings other apps saved (a scale's app, a watch, openScale).
 * Out: what the person chooses of what openHealth measures (core/healthOut.ts), so other apps see it. Every record
 * written carries a name ("openhealth-<name>"): writing it again replaces it. Records this app wrote are never read
 * back in, nor added up with the others'. Also in: training sessions (any app's: openGym, openRunning, a watch) and each day's steps
 * and active energy, as Health Connect adds them up from every app without counting twice. Those need their own
 * permissions (ACTIVITY), asked for with the others but optional: the body readings work without them.
 */
@CapacitorPlugin(name = "Health")
class HealthPlugin : Plugin() {
    companion object {
        val PERMISSIONS = setOf(
            HealthPermission.getReadPermission(WeightRecord::class),
            HealthPermission.getWritePermission(WeightRecord::class),
            HealthPermission.getReadPermission(BodyFatRecord::class),
            HealthPermission.getWritePermission(BodyFatRecord::class),
            HealthPermission.getReadPermission(BloodPressureRecord::class),
            HealthPermission.getWritePermission(BloodPressureRecord::class),
            HealthPermission.getReadPermission(RestingHeartRateRecord::class),
            HealthPermission.getReadPermission(OxygenSaturationRecord::class),
        )

        /** Sessions, steps and active energy (v0.3): asked for too, but the app works without them. */
        val ACTIVITY = setOf(
            HealthPermission.getReadPermission(ExerciseSessionRecord::class),
            HealthPermission.getReadPermission(StepsRecord::class),
            HealthPermission.getReadPermission(ActiveCaloriesBurnedRecord::class),
            HealthPermission.getReadPermission(TotalCaloriesBurnedRecord::class),
            HealthPermission.getReadPermission(DistanceRecord::class),
            HealthPermission.getReadPermission(ElevationGainedRecord::class),
            HealthPermission.getReadPermission(HeartRateRecord::class),
        )

        /** Health Connect's kind of exercise as core/sessions.ts's sports. */
        fun sportOf(type: Int): String = when (type) {
            ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING, ExerciseSessionRecord.EXERCISE_TYPE_WEIGHTLIFTING,
            ExerciseSessionRecord.EXERCISE_TYPE_CALISTHENICS -> "strength"
            ExerciseSessionRecord.EXERCISE_TYPE_RUNNING, ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL -> "run"
            ExerciseSessionRecord.EXERCISE_TYPE_WALKING -> "walk"
            ExerciseSessionRecord.EXERCISE_TYPE_HIKING -> "hike"
            ExerciseSessionRecord.EXERCISE_TYPE_BIKING, ExerciseSessionRecord.EXERCISE_TYPE_BIKING_STATIONARY -> "ride"
            ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_POOL, ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_OPEN_WATER -> "swim"
            ExerciseSessionRecord.EXERCISE_TYPE_SKIING -> "ski"
            ExerciseSessionRecord.EXERCISE_TYPE_SNOWBOARDING -> "snowboard"
            ExerciseSessionRecord.EXERCISE_TYPE_YOGA, ExerciseSessionRecord.EXERCISE_TYPE_PILATES, ExerciseSessionRecord.EXERCISE_TYPE_STRETCHING -> "yoga"
            ExerciseSessionRecord.EXERCISE_TYPE_HIGH_INTENSITY_INTERVAL_TRAINING, ExerciseSessionRecord.EXERCISE_TYPE_BOOT_CAMP -> "hiit"
            ExerciseSessionRecord.EXERCISE_TYPE_ROWING, ExerciseSessionRecord.EXERCISE_TYPE_ROWING_MACHINE -> "row"
            else -> "other"
        }

        /** Records older than 30 days before access was given need this one too (asked for when the phone has it). */
        const val HISTORY = HealthPermission.PERMISSION_READ_HEALTH_DATA_HISTORY

        /** What each kind that can be chosen (core/healthOut.ts OUT) is written as: its own permissions, asked for when it is turned on. */
        val OUT: Map<String, Set<KClass<out Record>>> = mapOf(
            "weight" to setOf(WeightRecord::class),
            "fat" to setOf(BodyFatRecord::class),
            "composition" to setOf(LeanBodyMassRecord::class, BodyWaterMassRecord::class, BoneMassRecord::class),
            "bp" to setOf(BloodPressureRecord::class),
            "hr" to setOf(HeartRateRecord::class),
            "resting_hr" to setOf(RestingHeartRateRecord::class),
            "spo2" to setOf(OxygenSaturationRecord::class),
            "hrv" to setOf(HeartRateVariabilityRmssdRecord::class),
            "sleep" to setOf(SleepSessionRecord::class),
            "steps" to setOf(StepsRecord::class),
        )

        fun writing(kinds: Collection<String>): Set<String> = kinds.flatMap { OUT[it].orEmpty() }.map { HealthPermission.getWritePermission(it) }.toSet()

        fun nameOf(id: String) = "openhealth-$id"

        /** A record as core/healthOut.ts HcOut says it; null for one Health Connect would refuse. */
        fun recordOf(m: JSONObject): Record? = runCatching {
            val type = m.getString("type")
            val zone = runCatching { ZoneId.of(m.getString("tz")) }.getOrDefault(ZoneId.systemDefault())
            fun time(key: String) = Instant.ofEpochMilli(m.getLong(key))
            fun off(at: Instant) = zone.rules.getOffset(at)
            val model = if (m.isNull("device")) null else m.optString("device").takeIf { it.isNotBlank() }
            val name = nameOf(m.getString("id"))
            val version = m.optLong("version", 1)
            val kind = when (type) {
                "weight", "fat", "lean", "water", "bone" -> Device.TYPE_SCALE
                "hr", "hrv", "sleep", "steps", "spo2" -> Device.TYPE_FITNESS_BAND
                else -> Device.TYPE_UNKNOWN
            }
            val meta = if (m.optBoolean("manual", false)) Metadata.manualEntry(clientRecordId = name, clientRecordVersion = version)
                else Metadata.autoRecorded(Device(type = kind, model = model), clientRecordId = name, clientRecordVersion = version)
            fun kg() = Mass.kilograms(m.getDouble("kg"))
            when (type) {
                "weight" -> time("at").let { WeightRecord(it, off(it), kg(), meta) }
                "lean" -> time("at").let { LeanBodyMassRecord(it, off(it), kg(), meta) }
                "water" -> time("at").let { BodyWaterMassRecord(it, off(it), kg(), meta) }
                "bone" -> time("at").let { BoneMassRecord(it, off(it), kg(), meta) }
                "fat" -> time("at").let { BodyFatRecord(it, off(it), Percentage(m.getDouble("pct")), meta) }
                "spo2" -> time("at").let { OxygenSaturationRecord(it, off(it), Percentage(m.getDouble("pct")), meta) }
                "resting_hr" -> time("at").let { RestingHeartRateRecord(it, off(it), m.getLong("bpm"), meta) }
                "hrv" -> time("at").let { HeartRateVariabilityRmssdRecord(it, off(it), m.getDouble("ms"), meta) }
                "bp" -> time("at").let {
                    BloodPressureRecord(time = it, zoneOffset = off(it), metadata = meta,
                        systolic = Pressure.millimetersOfMercury(m.getDouble("sys")), diastolic = Pressure.millimetersOfMercury(m.getDouble("dia")),
                        bodyPosition = BloodPressureRecord.BODY_POSITION_SITTING_DOWN,
                        measurementLocation = when (m.optString("arm")) {
                            "left" -> BloodPressureRecord.MEASUREMENT_LOCATION_LEFT_UPPER_ARM
                            "right" -> BloodPressureRecord.MEASUREMENT_LOCATION_RIGHT_UPPER_ARM
                            else -> BloodPressureRecord.MEASUREMENT_LOCATION_UNKNOWN
                        })
                }
                "hr" -> {
                    val list = m.getJSONArray("samples")
                    val samples = (0 until list.length()).map { i -> list.getJSONArray(i).let { HeartRateRecord.Sample(Instant.ofEpochMilli(it.getLong(0)), it.getLong(1)) } }
                    HeartRateRecord(time("start"), off(time("start")), time("end"), off(time("end")), samples, meta)
                }
                "steps" -> StepsRecord(time("start"), off(time("start")), time("end"), off(time("end")), m.getLong("count"), meta)
                "sleep" -> {
                    val list = m.getJSONArray("stages")
                    val stages = (0 until list.length()).map { i ->
                        list.getJSONArray(i).let { SleepSessionRecord.Stage(Instant.ofEpochMilli(it.getLong(0)), Instant.ofEpochMilli(it.getLong(1)), stageOf(it.getString(2))) }
                    }
                    SleepSessionRecord(time("start"), off(time("start")), time("end"), off(time("end")), meta, stages = stages)
                }
                else -> null
            }
        }.getOrNull()

        /** core/sleep.ts's stages as Health Connect's. */
        fun stageOf(stage: String): Int = when (stage) {
            "deep" -> SleepSessionRecord.STAGE_TYPE_DEEP
            "light" -> SleepSessionRecord.STAGE_TYPE_LIGHT
            "rem" -> SleepSessionRecord.STAGE_TYPE_REM
            "awake" -> SleepSessionRecord.STAGE_TYPE_AWAKE
            else -> SleepSessionRecord.STAGE_TYPE_SLEEPING
        }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private fun available() = HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE
    private fun client() = HealthConnectClient.getOrCreate(context)

    private fun historyAvailable() = runCatching {
        client().features.getFeatureStatus(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_HISTORY) == HealthConnectFeatures.FEATURE_STATUS_AVAILABLE
    }.getOrDefault(false)

    private fun asked() = PERMISSIONS + ACTIVITY + (if (historyAvailable()) setOf(HISTORY) else emptySet())

    private fun writes(got: Set<String>) = JSArray(OUT.keys.filter { got.containsAll(writing(listOf(it))) })

    /** { available: 'yes' | 'update' | 'no', granted, history: whether records older than 30 days can be read, activity, writes: the kinds it may write } */
    @PluginMethod
    fun status(call: PluginCall) {
        val available = when (HealthConnectClient.getSdkStatus(context)) {
            HealthConnectClient.SDK_AVAILABLE -> "yes"
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "update"
            else -> "no"
        }
        if (available != "yes") return call.resolve(JSObject().put("available", available).put("granted", false).put("history", false).put("activity", false).put("writes", JSArray()))
        scope.launch {
            val got = runCatching { client().permissionController.getGrantedPermissions() }.getOrDefault(emptySet())
            call.resolve(JSObject().put("available", available).put("granted", got.containsAll(PERMISSIONS)).put("history", HISTORY in got).put("activity", got.containsAll(ACTIVITY)).put("writes", writes(got)))
        }
    }

    /** { kinds }: asks to write those → { writes }, all the kinds it may write by then. */
    @PluginMethod
    fun requestWrite(call: PluginCall) {
        if (!available()) return call.reject("Health Connect is not available")
        val kinds = call.getArray("kinds")?.toList<String>().orEmpty()
        startActivityForResult(call, PermissionController.createRequestPermissionResultContract().createIntent(context, writing(kinds)), "writeResult")
    }

    @ActivityCallback
    private fun writeResult(call: PluginCall, result: ActivityResult) {
        scope.launch { call.resolve(JSObject().put("writes", writes(granted()))) }
    }

    @PluginMethod
    fun requestAccess(call: PluginCall) {
        if (!available()) return call.reject("Health Connect is not available")
        val intent = PermissionController.createRequestPermissionResultContract().createIntent(context, asked())
        startActivityForResult(call, intent, "accessResult")
    }

    @ActivityCallback
    private fun accessResult(call: PluginCall, result: ActivityResult) {
        val got = PermissionController.createRequestPermissionResultContract().parseResult(result.resultCode, result.data)
        call.resolve(JSObject().put("granted", got.containsAll(PERMISSIONS)).put("history", HISTORY in got).put("activity", got.containsAll(ACTIVITY)))
    }

    private suspend fun <T : Record> readAll(type: KClass<T>, since: Instant): List<T> {
        val out = mutableListOf<T>()
        var token: String? = null
        do {
            val r = client().readRecords(ReadRecordsRequest(type, TimeRangeFilter.after(since), pageSize = 1000, pageToken = token))
            out += r.records
            token = r.pageToken
        } while (token != null && out.size < 20_000)
        val own = context.packageName
        return out.filter { it.metadata.dataOrigin.packageName != own }
    }

    // ---------- What the others wrote, added up: Health Connect adds up every app's, this one's too ----------

    /** Since when this app has written [type]; null when it has not, and then there is nothing to leave out. */
    private suspend fun ownSince(type: KClass<out Record>): Instant? {
        val first = client().readRecords(ReadRecordsRequest(type, TimeRangeFilter.after(Instant.EPOCH), setOf(DataOrigin(context.packageName)), pageSize = 1)).records.firstOrNull()
        return when (first) {
            is StepsRecord -> first.startTime
            is HeartRateRecord -> first.startTime
            else -> null
        }
    }

    /** Every other app with some [type] between two times. None: nothing to add up (an empty filter would mean all of them). */
    private suspend fun others(type: KClass<out Record>, from: Instant, to: Instant): Set<DataOrigin> {
        val out = mutableSetOf<DataOrigin>()
        var token: String? = null
        do {
            val r = client().readRecords(ReadRecordsRequest(type, TimeRangeFilter.between(from, to), pageSize = 1000, pageToken = token))
            r.records.mapTo(out) { it.metadata.dataOrigin }
            token = r.pageToken
        } while (token != null)
        return out.filterTo(mutableSetOf()) { it.packageName != context.packageName }
    }

    private fun base(r: Record, at: Instant) = JSObject().put("id", r.metadata.id).put("at", at.toEpochMilli())
        .put("origin", r.metadata.dataOrigin.packageName).put("device", r.metadata.device?.model ?: JSONObject.NULL)

    /** { since }: what other apps saved from then on → { weight, fat, bp, restingHr, spo2, sessions }, each a list (sessions only with its permission). */
    @PluginMethod
    fun read(call: PluginCall) {
        if (!available()) return call.reject("Health Connect is not available")
        val since = Instant.ofEpochMilli(call.getLong("since") ?: 0L)
        scope.launch {
            try {
                val out = JSObject()
                out.put("weight", JSArray(readAll(WeightRecord::class, since).map { base(it, it.time).put("kg", it.weight.inKilograms) }))
                out.put("fat", JSArray(readAll(BodyFatRecord::class, since).map { base(it, it.time).put("pct", it.percentage.value) }))
                out.put("bp", JSArray(readAll(BloodPressureRecord::class, since).map {
                    base(it, it.time).put("sys", it.systolic.inMillimetersOfMercury).put("dia", it.diastolic.inMillimetersOfMercury)
                }))
                out.put("restingHr", JSArray(readAll(RestingHeartRateRecord::class, since).map { base(it, it.time).put("bpm", it.beatsPerMinute) }))
                out.put("spo2", JSArray(readAll(OxygenSaturationRecord::class, since).map { base(it, it.time).put("pct", it.percentage.value) }))
                // Left out without its permission: an empty list would say they were all deleted
                sessions(since)?.let { out.put("sessions", JSArray(it)) }
                call.resolve(out)
            } catch (e: SecurityException) {
                call.reject("permission", "permission", e)
            } catch (e: Exception) {
                call.reject(e.message ?: "could not read", e)
            }
        }
    }

    private suspend fun granted() = runCatching { client().permissionController.getGrantedPermissions() }.getOrDefault(emptySet())

    /**
     * Every session from then on, with what Health Connect adds up over its time from every app (a watch's heart rate
     * and distance for openGym's workout): active energy, distance, climb, heart rate. A metric without its
     * permission is left out; no session permission, null.
     */
    private suspend fun sessions(since: Instant): List<JSObject>? {
        val got = granted()
        if (HealthPermission.getReadPermission(ExerciseSessionRecord::class) !in got) return null
        val metrics = buildSet<AggregateMetric<*>> {
            if (HealthPermission.getReadPermission(ActiveCaloriesBurnedRecord::class) in got) add(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)
            if (HealthPermission.getReadPermission(TotalCaloriesBurnedRecord::class) in got) add(TotalCaloriesBurnedRecord.ENERGY_TOTAL)
            if (HealthPermission.getReadPermission(DistanceRecord::class) in got) add(DistanceRecord.DISTANCE_TOTAL)
            if (HealthPermission.getReadPermission(ElevationGainedRecord::class) in got) add(ElevationGainedRecord.ELEVATION_GAINED_TOTAL)
        }
        val pulse = HealthPermission.getReadPermission(HeartRateRecord::class) in got
        val pulseMetrics = setOf(HeartRateRecord.BPM_AVG, HeartRateRecord.BPM_MAX)
        val own = if (pulse) runCatching { ownSince(HeartRateRecord::class) }.getOrNull() else null
        return readAll(ExerciseSessionRecord::class, since).map { s ->
            val o = JSObject().put("id", s.metadata.id).put("start", s.startTime.toEpochMilli()).put("end", s.endTime.toEpochMilli())
                .put("type", s.exerciseType).put("sport", sportOf(s.exerciseType)).put("title", s.title ?: "")
                .put("origin", s.metadata.dataOrigin.packageName).put("clientRecordId", s.metadata.clientRecordId ?: JSONObject.NULL)
                .put("offsetS", s.startZoneOffset?.totalSeconds ?: JSONObject.NULL)
            if (metrics.isNotEmpty()) runCatching {
                val a = client().aggregate(AggregateRequest(metrics, TimeRangeFilter.between(s.startTime, s.endTime)))
                a[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.let { o.put("kcal", it.inKilocalories) }
                a[TotalCaloriesBurnedRecord.ENERGY_TOTAL]?.let { o.put("totalKcal", it.inKilocalories) }
                a[DistanceRecord.DISTANCE_TOTAL]?.let { o.put("distanceM", it.inMeters) }
                a[ElevationGainedRecord.ELEVATION_GAINED_TOTAL]?.let { o.put("elevGainM", it.inMeters) }
            }
            // Not the band's pulse that this app wrote: a reading every ten minutes says little of a workout
            if (pulse) runCatching {
                val from = if (own != null && s.endTime > own) others(HeartRateRecord::class, s.startTime, s.endTime).ifEmpty { return@runCatching } else emptySet()
                val a = client().aggregate(AggregateRequest(pulseMetrics, TimeRangeFilter.between(s.startTime, s.endTime), from))
                a[HeartRateRecord.BPM_AVG]?.let { o.put("hrAvg", it) }
                a[HeartRateRecord.BPM_MAX]?.let { o.put("hrMax", it) }
            }
            o
        }
    }

    /** { from, to } (YYYY-MM-DD, here): each day's steps (the other apps'), active and total energy → { days: [{ day, steps, activeKcal, totalKcal }] }. */
    @PluginMethod
    fun daily(call: PluginCall) {
        if (!available()) return call.reject("Health Connect is not available")
        val from = runCatching { LocalDate.parse(call.getString("from")) }.getOrNull() ?: return call.reject("from missing")
        val to = runCatching { LocalDate.parse(call.getString("to")) }.getOrNull() ?: return call.reject("to missing")
        scope.launch {
            try {
                val got = granted()
                val counted = HealthPermission.getReadPermission(StepsRecord::class) in got
                val metrics = buildSet<AggregateMetric<*>> {
                    if (HealthPermission.getReadPermission(ActiveCaloriesBurnedRecord::class) in got) add(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)
                    if (HealthPermission.getReadPermission(TotalCaloriesBurnedRecord::class) in got) add(TotalCaloriesBurnedRecord.ENERGY_TOTAL)
                }
                val here = ZoneId.systemDefault()
                val own = if (counted) ownSince(StepsRecord::class)?.atZone(here)?.toLocalDate() else null
                val byDay = sortedMapOf<LocalDate, JSObject>()
                fun day(d: LocalDate) = byDay.getOrPut(d) { JSObject().put("day", d.toString()).put("steps", JSONObject.NULL).put("activeKcal", JSONObject.NULL).put("totalKcal", JSONObject.NULL) }
                // A few months a request: each day is a bucket
                var start = from
                while ((counted || metrics.isNotEmpty()) && !start.isAfter(to)) {
                    // The days with steps of this app apart from those before: only in them are the others' looked for
                    val end = listOfNotNull(start.plusDays(90), to.plusDays(1), own?.takeIf { it.isAfter(start) }).min()
                    val range = TimeRangeFilter.between(start.atStartOfDay(), end.atStartOfDay())
                    if (metrics.isNotEmpty()) for (g in client().aggregateGroupByPeriod(AggregateGroupByPeriodRequest(metrics, range, Period.ofDays(1)))) {
                        g.result[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.let { day(g.startTime.toLocalDate()).put("activeKcal", it.inKilocalories) }
                        g.result[TotalCaloriesBurnedRecord.ENERGY_TOTAL]?.let { day(g.startTime.toLocalDate()).put("totalKcal", it.inKilocalories) }
                    }
                    if (counted) {
                        val mixed = own != null && !start.isBefore(own)
                        val whose = if (mixed) others(StepsRecord::class, start.atStartOfDay(here).toInstant(), end.atStartOfDay(here).toInstant()) else emptySet()
                        if (!mixed || whose.isNotEmpty()) for (g in client().aggregateGroupByPeriod(AggregateGroupByPeriodRequest(setOf(StepsRecord.COUNT_TOTAL), range, Period.ofDays(1), whose))) {
                            g.result[StepsRecord.COUNT_TOTAL]?.let { day(g.startTime.toLocalDate()).put("steps", it) }
                        }
                    }
                    start = end
                }
                val days = JSArray(byDay.values)
                call.resolve(JSObject().put("days", days))
            } catch (e: SecurityException) {
                call.reject("permission", "permission", e)
            } catch (e: Exception) {
                call.reject(e.message ?: "could not read", e)
            }
        }
    }

    /**
     * { from, to, minutes } (YYYY-MM-DD, here; three months at most): the other apps' steps every so many minutes, those with some, without
     * counting a source twice → { points: [[minute since the epoch, steps]] }.
     */
    @PluginMethod
    fun stepCurve(call: PluginCall) {
        if (!available()) return call.reject("Health Connect is not available")
        val from = runCatching { LocalDate.parse(call.getString("from")) }.getOrNull() ?: return call.reject("from missing")
        val to = runCatching { LocalDate.parse(call.getString("to")) }.getOrNull() ?: return call.reject("to missing")
        val every = Duration.ofMinutes((call.getInt("minutes") ?: 60).coerceIn(5, 60).toLong())
        scope.launch {
            try {
                val points = JSArray()
                if (HealthPermission.getReadPermission(StepsRecord::class) in granted()) {
                    val here = ZoneId.systemDefault()
                    val end = to.plusDays(1)
                    val own = ownSince(StepsRecord::class)
                    var start = maxOf(from, end.minusDays(93))
                    // A few days per request: Health Connect answers a limited number of stretches at once
                    while (start < end) {
                        val stop = minOf(start.plusDays(14), end)
                        val a = start.atStartOfDay(here).toInstant()
                        val b = stop.atStartOfDay(here).toInstant()
                        val mixed = own != null && own < b
                        val whose = if (mixed) others(StepsRecord::class, a, b) else emptySet()
                        val groups = if (mixed && whose.isEmpty()) emptyList()
                            else client().aggregateGroupByDuration(AggregateGroupByDurationRequest(setOf(StepsRecord.COUNT_TOTAL), TimeRangeFilter.between(a, b), every, whose))
                        for (g in groups) {
                            val steps = g.result[StepsRecord.COUNT_TOTAL] ?: continue
                            if (steps > 0) points.put(JSArray().put(g.startTime.epochSecond / 60).put(steps))
                        }
                        start = stop
                    }
                }
                call.resolve(JSObject().put("points", points))
            } catch (e: SecurityException) {
                call.reject("permission", "permission", e)
            } catch (e: Exception) {
                call.reject(e.message ?: "could not read", e)
            }
        }
    }

    /** Something written or deleted, and how it went. */
    private fun changing(call: PluginCall, work: suspend () -> JSObject) {
        if (!available()) return call.reject("Health Connect is not available")
        scope.launch {
            try {
                call.resolve(work())
            } catch (e: SecurityException) {
                call.reject("permission", "permission", e)
            } catch (e: Exception) {
                call.reject(e.message ?: "could not save", e)
            }
        }
    }

    /** { records } as core/healthOut.ts HcOut, each laid over the one of its name; one Health Connect would refuse is left out → { saved }. */
    @PluginMethod
    fun write(call: PluginCall) {
        val list = call.getArray("records") ?: return call.reject("records missing")
        changing(call) {
            val records = (0 until list.length()).mapNotNull { recordOf(list.getJSONObject(it)) }
            for (part in records.chunked(500)) client().insertRecords(part)
            JSObject().put("saved", records.size)
        }
    }

    /** { ids }: nights this app wrote, by their names. */
    @PluginMethod
    fun removeNights(call: PluginCall) {
        val names = call.getArray("ids")?.toList<String>().orEmpty().map { nameOf(it) }
        changing(call) {
            // One by one: someone may have deleted one there already, and that must not keep the rest
            for (name in names) try { client().deleteRecords(SleepSessionRecord::class, emptyList(), listOf(name)) } catch (e: SecurityException) { throw e } catch (_: Exception) {}
            JSObject()
        }
    }

    /** { kinds }: everything of those this app wrote. Health Connect lets an app delete only its own. */
    @PluginMethod
    fun wipe(call: PluginCall) {
        val kinds = call.getArray("kinds")?.toList<String>().orEmpty()
        changing(call) {
            val got = granted()
            for (type in kinds.flatMap { OUT[it].orEmpty() }) {
                if (HealthPermission.getWritePermission(type) in got) client().deleteRecords(type, TimeRangeFilter.after(Instant.EPOCH))
            }
            JSObject()
        }
    }

    /** Health Connect's own screen (data and permissions), or its store page when it needs installing. */
    @PluginMethod
    fun openSettings(call: PluginCall) {
        val intent = if (available()) HealthConnectClient.getHealthConnectManageDataIntent(context)
        else Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.apps.healthdata&url=healthconnect%3A%2F%2Fonboarding"))
        runCatching { activity.startActivity(intent) }
        call.resolve()
    }
}
