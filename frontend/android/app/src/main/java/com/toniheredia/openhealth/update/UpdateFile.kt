package com.toniheredia.openhealth.update

import java.io.File
import java.security.MessageDigest

/** The updater's rules, without Android types so they are unit-tested on their own (src/test). */
object UpdateFile {
    /** The one file the updater writes, in the cache's update/ folder (res/xml/file_paths.xml). */
    const val NAME = "openhealth-update.apk"

    private val HEX = Regex("[0-9a-fA-F]{64}")

    /** A SHA-256 in hex. Without one nothing is installed: a missing hash is not a pass. */
    fun hashOk(s: String?) = s != null && HEX.matches(s)

    fun urlOk(s: String?) = s != null && s.startsWith("https://")

    /** A .sha256 file ("<hash>  openHealth.apk", or the hash alone): the hash, or null. */
    fun hashFrom(text: String): String? = text.trim().split(Regex("\\s+")).firstOrNull()?.takeIf(::hashOk)?.lowercase()

    fun sha256(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(1 shl 16)
            while (true) { val n = input.read(buf); if (n < 0) break; md.update(buf, 0, n) }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }
}
