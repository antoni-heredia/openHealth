package com.toniheredia.openhealth.update

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * The app updating itself, as openGym's does: the APK of the latest GitHub release (frontend/src/lib/update.ts finds it)
 * downloaded natively into the cache (github.com's download has no CORS for the WebView), checked against the SHA-256
 * the release publishes beside it, and handed to the system installer. Android itself refuses an update signed with
 * another key, so only our own builds go in.
 *
 * The first time, Android asks to let openHealth install apps: the settings screen opens and the update carries on when
 * the person comes back. The installer is an activity, which Android does not let an app open from the background, so
 * if the download ends while another app is in front it waits for openHealth to be back.
 */
@CapacitorPlugin(name = "Update")
class UpdatePlugin : Plugin() {
    private var pending: File? = null

    /** { versionName, versionCode } of the app installed. */
    @PluginMethod
    fun info(call: PluginCall) {
        val p = context.packageManager.getPackageInfo(context.packageName, 0)
        val code = if (Build.VERSION.SDK_INT >= 28) p.longVersionCode else @Suppress("DEPRECATION") p.versionCode.toLong()
        call.resolve(JSObject().put("versionName", p.versionName).put("versionCode", code))
    }

    /** { url, sha256?, sha256Url? }: download (progress events), check, install. */
    @PluginMethod
    fun install(call: PluginCall) {
        val url = call.getString("url") ?: return call.reject("url missing")
        if (!UpdateFile.urlOk(url)) return call.reject("not an https address")
        thread(name = "openhealth-update") {
            try {
                val expected = call.getString("sha256")?.takeIf(UpdateFile::hashOk)
                    ?: call.getString("sha256Url")?.takeIf(UpdateFile::urlOk)?.let { UpdateFile.hashFrom(fetchText(it)) }
                    ?: return@thread call.reject("no checksum to check the download against", "checksum")
                val dir = File(context.cacheDir, "update").apply { mkdirs() }
                val file = File(dir, UpdateFile.NAME)
                // Already here from a try that did not end in the installer: not twice
                if (!(file.exists() && UpdateFile.sha256(file).equals(expected, true))) {
                    download(url, file)
                    if (!UpdateFile.sha256(file).equals(expected, true)) {
                        file.delete()
                        return@thread call.reject("the download does not match its checksum", "checksum")
                    }
                }
                activity.runOnUiThread { withPermission(call, file) }
            } catch (e: Exception) {
                call.reject("could not download the update: ${e.message}", "download")
            }
        }
    }

    /** Removes a downloaded update (it stays in the cache after it went in). */
    @PluginMethod
    fun forget(call: PluginCall) {
        File(context.cacheDir, "update").listFiles()?.forEach { it.delete() }
        call.resolve()
    }

    private fun withPermission(call: PluginCall, file: File) {
        if (context.packageManager.canRequestPackageInstalls()) return open(call, file)
        pending = file
        val i = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
        startActivityForResult(call, i, "afterPermission")
    }

    @ActivityCallback
    private fun afterPermission(call: PluginCall?, @Suppress("UNUSED_PARAMETER") result: ActivityResult) {
        call ?: return
        val file = pending ?: return call.reject("nothing to install")
        if (!context.packageManager.canRequestPackageInstalls()) return call.reject("not allowed to install apps", "permission")
        open(call, file)
    }

    private fun open(call: PluginCall, file: File) {
        pending = file
        if (activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) launch()
        call.resolve()
    }

    override fun handleOnResume() {
        super.handleOnResume()
        if (pending != null && context.packageManager.canRequestPackageInstalls()) launch()
    }

    private fun launch() {
        val file = pending ?: return
        pending = null
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val i = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        activity.startActivity(i)
    }

    private fun connect(url: String): HttpURLConnection {
        // github.com answers with a redirect to its file host: https to https, which HttpURLConnection follows
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = 15_000
        c.readTimeout = 30_000
        c.instanceFollowRedirects = true
        c.setRequestProperty("User-Agent", "openHealth")
        if (c.responseCode !in 200..299) throw IllegalStateException("HTTP ${c.responseCode}")
        return c
    }

    private fun fetchText(url: String): String = connect(url).run { try { inputStream.bufferedReader().readText().take(4096) } finally { disconnect() } }

    private fun download(url: String, to: File) {
        val c = connect(url)
        try {
            val total = c.contentLengthLong
            val part = File(to.path + ".part")
            var got = 0L
            var told = 0L
            c.inputStream.use { input ->
                part.outputStream().use { out ->
                    val buf = ByteArray(1 shl 16)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                        got += n
                        if (got - told > 256 * 1024 || got == total) {
                            told = got
                            notifyListeners("progress", JSObject().put("received", got).put("total", total))
                        }
                    }
                }
            }
            if (!part.renameTo(to)) throw IllegalStateException("could not keep the download")
        } finally {
            c.disconnect()
        }
    }
}
