package com.toniheredia.openhealth.scan

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning

/**
 * Reads one QR code with Google's code scanner (Google Play services draws the camera screen: the app asks for no
 * camera permission and keeps no frame). The web layer uses it to pair with a server: the web shows a QR with the
 * server's address and the code (frontend/src/views/Pair.tsx).
 */
@CapacitorPlugin(name = "Scan")
class ScanPlugin : Plugin() {
    /** → { text } with what the code says; rejects "cancelled" when closed without a code. */
    @PluginMethod
    fun qr(call: PluginCall) {
        val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
        GmsBarcodeScanning.getClient(activity, options).startScan()
            .addOnSuccessListener { code -> call.resolve(JSObject().put("text", code.rawValue ?: "")) }
            .addOnCanceledListener { call.reject("cancelled") }
            .addOnFailureListener { e -> call.reject(e.message ?: "scanner not available") }
    }
}
