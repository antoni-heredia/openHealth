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
import androidx.health.connect.client.records.OxygenSaturationRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.WeightRecord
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
 * Out: what openHealth read from the scale and the monitor, so other apps (openGym, openNutrition) see it. Every record
 * written carries the reading's id ("openhealth-<id>-<kind>"): writing it again changes nothing. Records this app wrote
 * are never read back in. Also in: training sessions (any app's: openGym, openRunning, a watch) and each day's steps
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

        /** The records for one reading as the web layer sends it: { id, type, at, value, manual, device }. */
        fun recordsOf(m: JSONObject, zone: ZoneId = ZoneId.systemDefault()): List<Record> {
            val id = m.getString("id")
            val at = Instant.ofEpochMilli(m.getLong("at"))
            val offset = zone.rules.getOffset(at)
            val v = m.getJSONObject("value")
            val manual = m.optBoolean("manual", false)
            val model = m.optString("device", "").takeIf { it.isNotBlank() }
            fun meta(kind: String, type: Int) = if (manual) Metadata.manualEntry(clientRecordId = "openhealth-$id-$kind", clientRecordVersion = 1)
                else Metadata.autoRecorded(Device(type = type, model = model), clientRecordId = "openhealth-$id-$kind", clientRecordVersion = 1)
            return when (m.getString("type")) {
                "weight" -> buildList {
                    add(WeightRecord(time = at, zoneOffset = offset, weight = Mass.kilograms(v.getDouble("kg")), metadata = meta("weight", Device.TYPE_SCALE)))
                    if (v.has("fatPct")) add(BodyFatRecord(time = at, zoneOffset = offset, percentage = Percentage(v.getDouble("fatPct")), metadata = meta("fat", Device.TYPE_SCALE)))
                }
                "bp" -> listOf(BloodPressureRecord(time = at, zoneOffset = offset, metadata = meta("bp", Device.TYPE_UNKNOWN),
                    systolic = Pressure.millimetersOfMercury(v.getDouble("sys")), diastolic = Pressure.millimetersOfMercury(v.getDouble("dia")),
                    bodyPosition = BloodPressureRecord.BODY_POSITION_SITTING_DOWN,
                    measurementLocation = when (v.optString("arm")) {
                        "left" -> BloodPressureRecord.MEASUREMENT_LOCATION_LEFT_UPPER_ARM
                        "right" -> BloodPressureRecord.MEASUREMENT_LOCATION_RIGHT_UPPER_ARM
                        else -> BloodPressureRecord.MEASUREMENT_LOCATION_UNKNOWN
                    }))
                else -> emptyList()
            }
        }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private fun available() = HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE
    private fun client() = HealthConnectClient.getOrCreate(context)

    private fun historyAvailable() = runCatching {
        client().features.getFeatureStatus(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_HISTORY) == HealthConnectFeatures.FEATURE_STATUS_AVAILABLE
    }.getOrDefault(false)

    private fun asked() = PERMISSIONS + ACTIVITY + (if (historyAvailable()) setOf(HISTORY) else emptySet())

    /** { available: 'yes' | 'update' | 'no', granted, history: whether records older than 30 days can be read, activity } */
    @PluginMethod
    fun status(call: PluginCall) {
        val available = when (HealthConnectClient.getSdkStatus(context)) {
            HealthConnectClient.SDK_AVAILABLE -> "yes"
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "update"
            else -> "no"
        }
        if (available != "yes") return call.resolve(JSObject().put("available", available).put("granted", false).put("history", false).put("activity", false))
        scope.launch {
            val got = runCatching { client().permissionController.getGrantedPermissions() }.getOrDefault(emptySet())
            call.resolve(JSObject().put("available", available).put("granted", got.containsAll(PERMISSIONS)).put("history", HISTORY in got).put("activity", got.containsAll(ACTIVITY)))
        }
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
            if (HealthPermission.getReadPermission(HeartRateRecord::class) in got) { add(HeartRateRecord.BPM_AVG); add(HeartRateRecord.BPM_MAX) }
        }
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
                a[HeartRateRecord.BPM_AVG]?.let { o.put("hrAvg", it) }
                a[HeartRateRecord.BPM_MAX]?.let { o.put("hrMax", it) }
            }
            o
        }
    }

    /** { from, to } (YYYY-MM-DD, here): each day's steps, active and total energy → { days: [{ day, steps, activeKcal, totalKcal }] }. */
    @PluginMethod
    fun daily(call: PluginCall) {
        if (!available()) return call.reject("Health Connect is not available")
        val from = runCatching { LocalDate.parse(call.getString("from")) }.getOrNull() ?: return call.reject("from missing")
        val to = runCatching { LocalDate.parse(call.getString("to")) }.getOrNull() ?: return call.reject("to missing")
        scope.launch {
            try {
                val got = granted()
                val metrics = buildSet<AggregateMetric<*>> {
                    if (HealthPermission.getReadPermission(StepsRecord::class) in got) add(StepsRecord.COUNT_TOTAL)
                    if (HealthPermission.getReadPermission(ActiveCaloriesBurnedRecord::class) in got) add(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)
                    if (HealthPermission.getReadPermission(TotalCaloriesBurnedRecord::class) in got) add(TotalCaloriesBurnedRecord.ENERGY_TOTAL)
                }
                val days = JSArray()
                // A few months a request: each day is a bucket
                var start = from
                while (metrics.isNotEmpty() && !start.isAfter(to)) {
                    val end = minOf(start.plusDays(90), to.plusDays(1))
                    val groups = client().aggregateGroupByPeriod(AggregateGroupByPeriodRequest(metrics,
                        TimeRangeFilter.between(start.atStartOfDay(), end.atStartOfDay()), Period.ofDays(1)))
                    for (g in groups) {
                        val steps = g.result[StepsRecord.COUNT_TOTAL]
                        val kcal = g.result[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.inKilocalories
                        val total = g.result[TotalCaloriesBurnedRecord.ENERGY_TOTAL]?.inKilocalories
                        if (steps == null && kcal == null && total == null) continue
                        days.put(JSObject().put("day", g.startTime.toLocalDate().toString()).put("steps", steps ?: JSONObject.NULL)
                            .put("activeKcal", kcal ?: JSONObject.NULL).put("totalKcal", total ?: JSONObject.NULL))
                    }
                    start = end
                }
                call.resolve(JSObject().put("days", days))
            } catch (e: SecurityException) {
                call.reject("permission", "permission", e)
            } catch (e: Exception) {
                call.reject(e.message ?: "could not read", e)
            }
        }
    }

    /**
     * { from, to, minutes } (YYYY-MM-DD, here; three months at most): the steps every so many minutes, those with some, without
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
                    var start = maxOf(from, end.minusDays(93))
                    // A few days per request: Health Connect answers a limited number of stretches at once
                    while (start < end) {
                        val stop = minOf(start.plusDays(14), end)
                        val groups = client().aggregateGroupByDuration(AggregateGroupByDurationRequest(setOf(StepsRecord.COUNT_TOTAL),
                            TimeRangeFilter.between(start.atStartOfDay(here).toInstant(), stop.atStartOfDay(here).toInstant()), every))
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

    /** { measurements: [{ id, type, at, value, manual, device }] }: weights (with body fat) and blood pressures. */
    @PluginMethod
    fun write(call: PluginCall) {
        if (!available()) return call.reject("Health Connect is not available")
        val list = call.getArray("measurements") ?: return call.reject("measurements missing")
        val records = try {
            (0 until list.length()).flatMap { recordsOf(list.getJSONObject(it)) }
        } catch (e: Exception) { return call.reject("not a reading: ${e.message}") }
        scope.launch {
            try {
                if (records.isNotEmpty()) client().insertRecords(records)
                call.resolve(JSObject().put("saved", records.size))
            } catch (e: SecurityException) {
                call.reject("permission", "permission", e)
            } catch (e: Exception) {
                call.reject(e.message ?: "could not save", e)
            }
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
