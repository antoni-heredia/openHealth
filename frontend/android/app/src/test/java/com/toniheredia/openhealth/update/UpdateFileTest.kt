package com.toniheredia.openhealth.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class UpdateFileTest {
    private val hash = "a".repeat(64)

    @Test fun aHashIsSixtyFourHexCharacters() {
        assertTrue(UpdateFile.hashOk(hash))
        assertFalse(UpdateFile.hashOk(null))
        assertFalse(UpdateFile.hashOk(""))
        assertFalse(UpdateFile.hashOk("a".repeat(63)))
        assertFalse(UpdateFile.hashOk("g".repeat(64)))
    }

    @Test fun theHashOfASha256File() {
        assertEquals(hash, UpdateFile.hashFrom("${hash.uppercase()}  openHealth.apk\n"))
        assertEquals(hash, UpdateFile.hashFrom(hash))
        // An error page saved as the file is no hash
        assertNull(UpdateFile.hashFrom("<html>504 Gateway Time-out</html>"))
        assertNull(UpdateFile.hashFrom(""))
    }

    @Test fun onlyHttps() {
        assertTrue(UpdateFile.urlOk("https://github.com/x/y/releases/latest/download/openHealth.apk"))
        assertFalse(UpdateFile.urlOk("http://github.com/x"))
        assertFalse(UpdateFile.urlOk("file:///sdcard/x.apk"))
        assertFalse(UpdateFile.urlOk(null))
    }

    @Test fun sha256OfAFile() {
        val f = File.createTempFile("openhealth", ".apk")
        f.writeText("abc")
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", UpdateFile.sha256(f))
        f.delete()
    }
}
