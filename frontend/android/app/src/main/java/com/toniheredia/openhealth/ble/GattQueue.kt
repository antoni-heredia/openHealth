package com.toniheredia.openhealth.ble

/**
 * One GATT operation at a time, as Android wants: starting a second one before the first is answered loses it without a
 * word. Each has a time limit, because some devices never answer.
 *
 * An answer only ends the operation it belongs to: some bands (the H59) open an MTU exchange on their own right after
 * connecting, and its onMtuChanged would otherwise pass for the end of whatever was being waited for.
 *
 * No Android here, for the tests. Not thread-safe: always from the main thread.
 */
class GattQueue(private val after: (ms: Long, run: () -> Unit) -> (() -> Unit)) {
    enum class Kind { MTU, DISCOVER, SUBSCRIBE, READ, WRITE }

    /**
     * [key] tells apart the operations of a kind (the characteristic). [start] says whether Android took it. [end] gets
     * null when it went well, or 'failed', 'timeout' or what clear() was given.
     */
    class Op(val kind: Kind, val key: String, val ms: Long, val start: () -> Boolean, val end: (problem: String?, data: ByteArray?) -> Unit)

    private val waiting = ArrayDeque<Op>()
    private var running: Op? = null
    private var cancelTimer: () -> Unit = {}

    fun add(op: Op) {
        waiting.addLast(op)
        next()
    }

    fun answered(kind: Kind, key: String, ok: Boolean, data: ByteArray? = null) {
        val op = running ?: return
        if (op.kind == kind && op.key == key) finish(op, if (ok) null else "failed", data)
    }

    /** The connection is over: whatever was waiting is told so. */
    fun clear(problem: String) {
        cancelTimer()
        val all = listOfNotNull(running) + waiting
        running = null
        waiting.clear()
        all.forEach { it.end(problem, null) }
    }

    private fun finish(op: Op, problem: String?, data: ByteArray?) {
        cancelTimer()
        running = null
        op.end(problem, data)
        next()
    }

    private fun next() {
        // An end() may add operations, or clear them all: it is looked at again each time
        while (running == null) {
            val op = waiting.removeFirstOrNull() ?: return
            running = op
            if (op.start()) {
                if (running === op) cancelTimer = after(op.ms) { if (running === op) finish(op, "timeout", null) }
                return
            }
            if (running !== op) continue
            running = null
            op.end("failed", null)
        }
    }
}
