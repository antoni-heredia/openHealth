package com.toniheredia.openhealth.share

import android.content.ContentValues
import android.content.Intent
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import androidx.core.content.FileProvider
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File

/**
 * An image the web layer drew (a chart's share card, frontend/src/lib/shareCard.ts) to the system's share sheet
 * (written to the cache, offered through the app's FileProvider, readable only by the app it goes to), or into the
 * gallery.
 */
@CapacitorPlugin(name = "Share")
class SharePlugin : Plugin() {
    /** The photos the camera app took for an image: used once, and nobody else would delete them. */
    override fun load() {
        context.getExternalFilesDir(Environment.DIRECTORY_PICTURES)?.listFiles { f -> f.name.startsWith("JPEG_") }?.forEach { it.delete() }
    }

    private fun nameOf(call: PluginCall) = (call.getString("name") ?: "openhealth").replace(Regex("[^A-Za-z0-9._-]"), "-").take(60)

    /** { png: base64, name }: into Pictures/openHealth, without asking for any permission (Android 10 and later). */
    @PluginMethod
    fun save(call: PluginCall) {
        val png = call.getString("png") ?: return call.reject("png missing")
        val r = context.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "${nameOf(call)}.png")
            put(MediaStore.Images.Media.MIME_TYPE, "image/png")
            put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/openHealth")
            put(MediaStore.Images.Media.IS_PENDING, 1)
        }
        val uri = r.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: return call.reject("could not save")
        try {
            r.openOutputStream(uri)?.use { it.write(Base64.decode(png, Base64.DEFAULT)) } ?: throw IllegalStateException("no stream")
            r.update(uri, ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }, null, null)
            call.resolve()
        } catch (e: Exception) {
            r.delete(uri, null, null)
            call.reject("could not save: ${e.message}")
        }
    }

    /** { png: base64, name, text? } */
    @PluginMethod
    fun image(call: PluginCall) {
        val png = call.getString("png") ?: return call.reject("png missing")
        val name = nameOf(call)
        try {
            val dir = File(context.cacheDir, "share").apply { mkdirs() }
            // Only the last one is kept: they are made again when needed
            dir.listFiles()?.forEach { it.delete() }
            val file = File(dir, "$name.png")
            file.writeBytes(Base64.decode(png, Base64.DEFAULT))
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
            val send = Intent(Intent.ACTION_SEND).apply {
                type = "image/png"
                putExtra(Intent.EXTRA_STREAM, uri)
                call.getString("text")?.let { putExtra(Intent.EXTRA_TEXT, it) }
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
            call.resolve()
        } catch (e: Exception) {
            call.reject("could not share: ${e.message}")
        }
    }
}
