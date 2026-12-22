package com.toniheredia.openhealth.health

import androidx.health.connect.client.records.ExerciseSessionRecord
import org.junit.Assert.assertEquals
import org.junit.Test

/** Health Connect's kinds of exercise as core/sessions.ts's sports (the same list in core/sessions.ts SPORTS). */
class SportTest {
    @Test fun theUsualOnes() {
        assertEquals("strength", HealthPlugin.sportOf(ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING))
        assertEquals("strength", HealthPlugin.sportOf(ExerciseSessionRecord.EXERCISE_TYPE_WEIGHTLIFTING))
        assertEquals("run", HealthPlugin.sportOf(ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL))
        assertEquals("ride", HealthPlugin.sportOf(ExerciseSessionRecord.EXERCISE_TYPE_BIKING_STATIONARY))
        assertEquals("ski", HealthPlugin.sportOf(ExerciseSessionRecord.EXERCISE_TYPE_SKIING))
        assertEquals("snowboard", HealthPlugin.sportOf(ExerciseSessionRecord.EXERCISE_TYPE_SNOWBOARDING))
        assertEquals("swim", HealthPlugin.sportOf(ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_OPEN_WATER))
    }

    @Test fun anythingElseIsOther() {
        assertEquals("other", HealthPlugin.sportOf(ExerciseSessionRecord.EXERCISE_TYPE_GOLF))
        assertEquals("other", HealthPlugin.sportOf(-1))
    }

    @Test fun onlySportsCoreKnows() {
        val core = setOf("strength", "run", "walk", "hike", "ride", "swim", "ski", "snowboard", "yoga", "hiit", "row", "other")
        for (t in -1..120) assert(HealthPlugin.sportOf(t) in core) { "type $t" }
    }
}
