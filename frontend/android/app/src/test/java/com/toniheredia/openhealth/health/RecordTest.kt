package com.toniheredia.openhealth.health

import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.BloodPressureRecord
import androidx.health.connect.client.records.BodyFatRecord
import androidx.health.connect.client.records.BodyWaterMassRecord
import androidx.health.connect.client.records.BoneMassRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.HeartRateVariabilityRmssdRecord
import androidx.health.connect.client.records.LeanBodyMassRecord
import androidx.health.connect.client.records.OxygenSaturationRecord
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.records.metadata.Device
import androidx.health.connect.client.records.metadata.Metadata
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What core/healthOut.ts says, as Health Connect's records. */
class RecordTest {
    private val at = 1_798_441_200_000L // 2026-12-28 07:00 UTC
    private val hour = 3_600_000L
    private fun of(rest: String) = HealthPlugin.recordOf(JSONObject("""{"id":"x","version":7,"tz":"Europe/Madrid","device":"H59 Ultra",$rest}"""))

    @Test fun aNameAVersionAndItsTimeZone() {
        val r = of(""""type":"weight","at":$at,"kg":80.25""") as WeightRecord
        assertEquals("openhealth-x", r.metadata.clientRecordId)
        assertEquals(7L, r.metadata.clientRecordVersion)
        assertEquals("H59 Ultra", r.metadata.device?.model)
        assertEquals(3600, r.zoneOffset?.totalSeconds)
        assertEquals(80.25, r.weight.inKilograms, 0.001)
    }

    @Test fun typedInIsSaidToBe() {
        val r = HealthPlugin.recordOf(JSONObject("""{"id":"x","version":1,"tz":"Europe/Madrid","device":null,"manual":true,"type":"spo2","at":$at,"pct":97}""")) as OxygenSaturationRecord
        assertEquals(Metadata.RECORDING_METHOD_MANUAL_ENTRY, r.metadata.recordingMethod)
        assertEquals(97.0, r.percentage.value, 0.001)
    }

    @Test fun theOnesOfOneMoment() {
        assertTrue(of(""""type":"fat","at":$at,"pct":20""") is BodyFatRecord)
        assertTrue(of(""""type":"lean","at":$at,"kg":64""") is LeanBodyMassRecord)
        assertTrue(of(""""type":"water","at":$at,"kg":44""") is BodyWaterMassRecord)
        assertTrue(of(""""type":"bone","at":$at,"kg":3.1""") is BoneMassRecord)
        assertEquals(52L, (of(""""type":"resting_hr","at":$at,"bpm":52""") as RestingHeartRateRecord).beatsPerMinute)
        assertEquals(45.0, (of(""""type":"hrv","at":$at,"ms":45""") as HeartRateVariabilityRmssdRecord).heartRateVariabilityMillis, 0.001)
        val bp = of(""""type":"bp","at":$at,"sys":120,"dia":80,"arm":"left"""") as BloodPressureRecord
        assertEquals(120.0, bp.systolic.inMillimetersOfMercury, 0.001)
        assertEquals(BloodPressureRecord.MEASUREMENT_LOCATION_LEFT_UPPER_ARM, bp.measurementLocation)
    }

    @Test fun theOnesThatLast() {
        val hr = of(""""type":"hr","start":$at,"end":${at + hour},"samples":[[$at,60],[${at + 600_000},64]]""") as HeartRateRecord
        assertEquals(listOf(60L, 64L), hr.samples.map { it.beatsPerMinute })
        assertEquals(Device.TYPE_FITNESS_BAND, hr.metadata.device?.type)
        assertEquals(500L, (of(""""type":"steps","start":$at,"end":${at + hour},"count":500""") as StepsRecord).count)
        val night = of(""""type":"sleep","start":$at,"end":${at + 3 * hour},"stages":[[$at,${at + hour},"light"],[${at + hour},${at + 2 * hour},"deep"],[${at + 2 * hour},${at + 3 * hour},"rem"]]""") as SleepSessionRecord
        assertEquals(listOf(SleepSessionRecord.STAGE_TYPE_LIGHT, SleepSessionRecord.STAGE_TYPE_DEEP, SleepSessionRecord.STAGE_TYPE_REM), night.stages.map { it.stage })
        assertTrue((of(""""type":"sleep","start":$at,"end":${at + hour},"stages":[]""") as SleepSessionRecord).stages.isEmpty())
    }

    /** One that would be refused is left out, and does not keep the rest from being written. */
    @Test fun whatIsWrongIsLeftOut() {
        assertNull(of(""""type":"hrv","at":$at,"ms":400"""))
        assertNull(of(""""type":"steps","start":$at,"end":$at,"count":5"""))
        assertNull(of(""""type":"stress","at":$at,"value":40"""))
        assertNull(of(""""type":"weight","at":$at"""))
    }

    /** The kinds are core/healthOut.ts's, and the manifest declares what each asks for. */
    @Test fun kindsAndPermissions() {
        fun root(from: File): File = if (File(from, "core/healthOut.ts").exists()) from else root(from.parentFile!!)
        val top = root(File("").absoluteFile)
        val kinds = Regex("OUT = \\[(.*?)]").find(File(top, "core/healthOut.ts").readText())!!.groupValues[1].split(",").map { it.trim().trim('\'') }
        assertEquals(kinds, HealthPlugin.OUT.keys.toList())
        val manifest = File(top, "frontend/android/app/src/main/AndroidManifest.xml").readText()
        for (p in HealthPlugin.writing(kinds) + HealthPlugin.PERMISSIONS + HealthPlugin.ACTIVITY) assertTrue(p, "\"$p\"" in manifest)
        assertTrue(HealthPermission.getWritePermission(SleepSessionRecord::class) in HealthPlugin.writing(listOf("sleep")))
    }
}
