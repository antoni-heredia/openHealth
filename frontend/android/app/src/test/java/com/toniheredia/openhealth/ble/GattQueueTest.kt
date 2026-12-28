package com.toniheredia.openhealth.ble

import com.toniheredia.openhealth.ble.GattQueue.Kind
import com.toniheredia.openhealth.ble.GattQueue.Op
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class GattQueueTest {
    private var timer: (() -> Unit)? = null
    private val log = mutableListOf<String>()
    private val queue = GattQueue { _, run -> timer = run; { timer = null } }

    private fun op(kind: Kind, key: String = "", starts: Boolean = true, then: () -> Unit = {}) =
        Op(kind, key, 1000, { log += "start $kind$key"; starts }) { problem, _ -> log += "end $kind$key ${problem ?: "ok"}"; then() }

    @Test fun oneAtATime() {
        queue.add(op(Kind.SUBSCRIBE, "a"))
        queue.add(op(Kind.WRITE, "b"))
        assertEquals(listOf("start SUBSCRIBEa"), log)
        queue.answered(Kind.SUBSCRIBE, "a", true)
        assertEquals(listOf("start SUBSCRIBEa", "end SUBSCRIBEa ok", "start WRITEb"), log)
        queue.answered(Kind.WRITE, "b", false)
        assertEquals("end WRITEb failed", log.last())
    }

    /** The H59 changes the MTU on its own while the services are being discovered. */
    @Test fun anAnswerNobodyAskedForEndsNothing() {
        queue.add(op(Kind.DISCOVER))
        queue.answered(Kind.MTU, "", true)
        queue.answered(Kind.WRITE, "b", true)
        assertEquals(listOf("start DISCOVER"), log)
        queue.answered(Kind.DISCOVER, "", true)
        assertEquals("end DISCOVER ok", log.last())
        queue.answered(Kind.DISCOVER, "", true)
        assertEquals(2, log.size)
    }

    @Test fun theDataOfARead() {
        var got: ByteArray? = null
        queue.add(Op(Kind.READ, "fw", 1000, { true }) { _, data -> got = data })
        queue.answered(Kind.READ, "fw", true, byteArrayOf(1, 2))
        assertArrayEquals(byteArrayOf(1, 2), got)
    }

    @Test fun silenceGoesOnWithTheNext() {
        queue.add(op(Kind.MTU))
        queue.add(op(Kind.DISCOVER))
        timer!!()
        assertEquals(listOf("start MTU", "end MTU timeout", "start DISCOVER"), log)
        // The late answer ends nothing
        queue.answered(Kind.MTU, "", true)
        assertEquals(3, log.size)
    }

    @Test fun oneThatCannotStartDoesNotStopTheRest() {
        queue.add(op(Kind.READ, "x", starts = false))
        queue.add(op(Kind.READ, "y"))
        assertEquals(listOf("start READx", "end READx failed", "start READy"), log)
    }

    @Test fun theNextOneIsAddedFromTheEndOfTheLast() {
        queue.add(op(Kind.MTU) { queue.add(op(Kind.DISCOVER)) })
        queue.answered(Kind.MTU, "", true)
        assertEquals(listOf("start MTU", "end MTU ok", "start DISCOVER"), log)
        assertEquals(1, log.count { it == "start DISCOVER" })
    }

    @Test fun theConnectionIsOver() {
        queue.add(op(Kind.WRITE, "a"))
        queue.add(op(Kind.WRITE, "b"))
        queue.clear("disconnected")
        assertEquals(listOf("start WRITEa", "end WRITEa disconnected", "end WRITEb disconnected"), log)
        queue.answered(Kind.WRITE, "a", true)
        assertEquals(3, log.size)
        assertEquals(null, timer)
    }
}
