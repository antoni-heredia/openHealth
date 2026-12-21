package com.toniheredia.openhealth.health

import android.content.Intent
import android.net.Uri
import androidx.activity.result.ActivityResult
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.HealthConnectFeatures
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.BloodPressureRecord
import androidx.health.connect.client.records.BodyFatRecord
import androidx.health.connect.client.records.OxygenSaturationRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.records.metadata.Device
import androidx.health.connect.client.records.metadata.Metadata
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
import java.time.Instant
import java.time.ZoneId
import kotlin.reflect.KClass

/**
 * Health Connect, Android's health store. In: the body readings other apps saved (a scale's app, a watch, openScale).
 * Out: what openHealth read from the scale and the monitor, so other apps (openGym, openNutrition) see it. Every record
 * written carries the reading's id ("openhealth-<id>-<kind>"): writing it again changes nothing. Records this app wrote
 * are never read back in.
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

    private fun asked() = if (historyAvailable()) PERMISSIONS + HISTORY else PERMISSIONS

    /** { available: 'yes' | 'update' | 'no', granted, history: whether records older than 30 days can be read } */
    @PluginMethod
    fun status(call: PluginCall) {
        val available = when (HealthConnectClient.getSdkStatus(context)) {
            HealthConnectClient.SDK_AVAILABLE -> "yes"
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "update"
            else -> "no"
        }
        if (available != "yes") return call.resolve(JSObject().put("available", available).put("granted", false).put("history", false))
        scope.launch {
            val got = runCatching { client().permissionController.getGrantedPermissions() }.getOrDefault(emptySet())
            call.resolve(JSObject().put("available", available).put("granted", got.containsAll(PERMISSIONS)).put("history", HISTORY in got))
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
        call.resolve(JSObject().put("granted", got.containsAll(PERMISSIONS)).put("history", HISTORY in got))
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

    /** { since }: what other apps saved from then on → { weight, fat, bp, restingHr, spo2 }, each a list. */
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
                call.resolve(out)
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
