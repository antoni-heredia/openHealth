package com.toniheredia.openhealth.ble

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.util.Log
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import java.util.UUID

/**
 * Bluetooth for the scale and the blood-pressure monitor. Only the radio is here: it hands the raw bytes to the web
 * layer, where core/xiaomi.ts and core/gatt.ts read them (tested there, the same rules on every platform).
 *
 * - The Xiaomi body-composition scales broadcast each weigh-in in their advertisements (service data 0x181B): a scan
 *   sends every one as a "scale" event, nothing is connected.
 * - A standard blood-pressure monitor (service 0x1810) is connected to, its clock set when it lets us (Current Time
 *   0x2A2B, bytes made by core/gatt.ts), and its measurements (0x2A35) arrive as indications: the stored ones on
 *   connect. When it goes quiet, or hangs up, the readings come back in the call's answer.
 */
@CapacitorPlugin(
    name = "Ble",
    permissions = [Permission(alias = "bluetooth", strings = [Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT])],
)
class BlePlugin : Plugin() {
    companion object {
        private const val TAG = "Ble"
        private fun uuid16(s: String) = UUID.fromString("0000$s-0000-1000-8000-00805f9b34fb")
        val MI_SCALE: UUID = uuid16("181b")
        val BP_SERVICE: UUID = uuid16("1810")
        val BP_MEASUREMENT: UUID = uuid16("2a35")
        val CURRENT_TIME_SERVICE: UUID = uuid16("1805")
        val CURRENT_TIME: UUID = uuid16("2a2b")
        val CCCD: UUID = uuid16("2902")

        fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }
        fun bytes(hex: String) = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    }

    private val main = Handler(Looper.getMainLooper())
    private val adapter by lazy { context.getSystemService(BluetoothManager::class.java)?.adapter }

    private fun ready(call: PluginCall): Boolean {
        if (getPermissionState("bluetooth") != PermissionState.GRANTED) { call.reject("permission", "permission"); return false }
        if (adapter?.isEnabled != true) { call.reject("bluetooth-off", "bluetooth-off"); return false }
        return true
    }

    /** { bluetooth: 'on' | 'off' | 'none' } */
    @PluginMethod
    fun status(call: PluginCall) {
        val a = adapter
        call.resolve(JSObject().put("bluetooth", if (a == null) "none" else if (a.isEnabled) "on" else "off"))
    }

    // ---------- The scale: advertisements only ----------

    private var scaleCall: PluginCall? = null
    private val stopScaleLater = Runnable { stopScale() }

    private val scaleCallback = object : ScanCallback() {
        @SuppressLint("MissingPermission")
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            val data = result.scanRecord?.getServiceData(ParcelUuid(MI_SCALE)) ?: return
            val name = result.scanRecord?.deviceName ?: runCatching { result.device.name }.getOrNull() ?: ""
            notifyListeners("scale", JSObject().put("address", result.device.address).put("name", name)
                .put("rssi", result.rssi).put("data", hex(data)).put("at", System.currentTimeMillis()))
        }

        override fun onScanFailed(errorCode: Int) {
            notifyListeners("scale", JSObject().put("error", "scan-failed-$errorCode"))
            stopScale()
        }
    }

    /** { seconds = 90 }: "scale" events until stopScale() or the time runs out. */
    @SuppressLint("MissingPermission")
    @PluginMethod
    fun startScale(call: PluginCall) {
        if (!ready(call)) return
        val scanner = adapter?.bluetoothLeScanner ?: return call.reject("bluetooth-off", "bluetooth-off")
        stopScale()
        // An empty data mask matches any service data under the UUID
        val filters = listOf(
            ScanFilter.Builder().setServiceData(ParcelUuid(MI_SCALE), ByteArray(0)).build(),
            ScanFilter.Builder().setDeviceName("MIBFS").build(),
            ScanFilter.Builder().setDeviceName("MIBCS").build(),
        )
        val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .setCallbackType(ScanSettings.CALLBACK_TYPE_ALL_MATCHES).setReportDelay(0).build()
        try {
            scanner.startScan(filters, settings, scaleCallback)
        } catch (e: Exception) {
            return call.reject(e.message ?: "scan failed")
        }
        scaleCall = call
        main.postDelayed(stopScaleLater, (call.getInt("seconds") ?: 90) * 1000L)
        call.resolve()
    }

    @SuppressLint("MissingPermission")
    private fun stopScale() {
        main.removeCallbacks(stopScaleLater)
        if (scaleCall == null) return
        scaleCall = null
        runCatching { adapter?.bluetoothLeScanner?.stopScan(scaleCallback) }
        notifyListeners("scale", JSObject().put("stopped", true))
    }

    @PluginMethod
    fun stopScale(call: PluginCall) { stopScale(); call.resolve() }

    // ---------- The blood-pressure monitor: connect, set the clock, take what it has ----------

    private var monitorCall: PluginCall? = null
    private var gatt: BluetoothGatt? = null
    private var timeBytes: ByteArray? = null
    private val records = mutableListOf<String>()
    private var pairing = false
    private val finishLater = Runnable { finishMonitor(null) }
    private val giveUp = Runnable { finishMonitor(if (gatt == null) "not-found" else "nothing-sent") }

    private fun phase(p: String) = notifyListeners("monitor", JSObject().put("phase", p))

    private val monitorScan = object : ScanCallback() {
        @SuppressLint("MissingPermission")
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            if (gatt != null || monitorCall == null) return
            runCatching { adapter?.bluetoothLeScanner?.stopScan(this) }
            connect(result.device, auto = false)
        }

        override fun onScanFailed(errorCode: Int) { finishMonitor("scan-failed") }
    }

    /**
     * { address?, time? (hex of a Current Time value), seconds = 60 } → { address, name, records: [hex] }. Without an
     * address it takes the first monitor that shows up.
     */
    @SuppressLint("MissingPermission")
    @PluginMethod
    fun readMonitor(call: PluginCall) {
        if (!ready(call)) return
        if (monitorCall != null) return call.reject("busy", "busy")
        call.setKeepAlive(false)
        monitorCall = call
        records.clear()
        timeBytes = call.getString("time")?.takeIf { it.length == 20 }?.let(::bytes)
        main.postDelayed(giveUp, (call.getInt("seconds") ?: 60) * 1000L)
        val address = call.getString("address")
        phase("searching")
        if (address != null) {
            // Remembered: connect straight away (the call waits until it comes in range)
            val device = runCatching { adapter?.getRemoteDevice(address) }.getOrNull() ?: return finishMonitor("bad-address")
            connect(device, auto = true)
        } else {
            val filter = ScanFilter.Builder().setServiceUuid(ParcelUuid(BP_SERVICE)).build()
            adapter?.bluetoothLeScanner?.startScan(listOf(filter), ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), monitorScan)
        }
    }

    @PluginMethod
    fun cancelMonitor(call: PluginCall) { finishMonitor("cancelled"); call.resolve() }

    @SuppressLint("MissingPermission")
    private fun connect(device: BluetoothDevice, auto: Boolean) {
        phase("connecting")
        // autoConnect for a remembered monitor: reached when it wakes up to send, without scanning. One just found
        // is connected to at once
        gatt = device.connectGatt(context, auto, gattCallback, BluetoothDevice.TRANSPORT_LE)
    }

    @SuppressLint("MissingPermission")
    private fun finishMonitor(problem: String?) {
        main.removeCallbacks(finishLater)
        main.removeCallbacks(giveUp)
        runCatching { adapter?.bluetoothLeScanner?.stopScan(monitorScan) }
        val g = gatt
        gatt = null
        runCatching { g?.disconnect() }
        runCatching { g?.close() }
        if (pairing) runCatching { context.unregisterReceiver(bondReceiver) }
        pairing = false
        val call = monitorCall ?: return
        monitorCall = null
        // Readings that arrived count, whatever ended the wait
        if (records.isEmpty() && problem != null) {
            phase("failed")
            return call.reject(problem, problem)
        }
        phase("done")
        val name = runCatching { g?.device?.name }.getOrNull() ?: ""
        call.resolve(JSObject().put("address", g?.device?.address).put("name", name).put("records", JSArray(records.toList())))
    }

    private val gattCallback = object : BluetoothGattCallback() {
        @SuppressLint("MissingPermission")
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            if (g !== gatt) return
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                phase("connected")
                main.post { g.discoverServices() }
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                // Monitors hang up once they have sent everything
                if (records.isNotEmpty()) main.post { finishMonitor(null) }
            }
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            if (g !== gatt) return
            if (g.getService(BP_SERVICE)?.getCharacteristic(BP_MEASUREMENT) == null) {
                main.post { finishMonitor("not-a-monitor") }
                return
            }
            main.post { if (!setClock(g)) subscribe(g) }
        }

        override fun onCharacteristicWrite(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) {
            // The clock is a courtesy: subscribe whether it took it or not
            if (c.uuid == CURRENT_TIME) main.post { subscribe(g) }
        }

        override fun onDescriptorWrite(g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int) {
            if (status == BluetoothGatt.GATT_SUCCESS) {
                phase("reading")
                // Nothing within 20 s of subscribing: it has nothing stored
                main.removeCallbacks(finishLater)
                main.postDelayed(finishLater, 20_000)
                return
            }
            if (status == BluetoothGatt.GATT_INSUFFICIENT_AUTHENTICATION || status == BluetoothGatt.GATT_INSUFFICIENT_ENCRYPTION) main.post { pair(g) }
            else main.post { finishMonitor("refused") }
        }

        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray) = received(c, value)

        @Deprecated("Android 12 and below")
        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic) = received(c, c.value ?: ByteArray(0))
    }

    private fun received(c: BluetoothGattCharacteristic, value: ByteArray) {
        if (c.uuid != BP_MEASUREMENT || value.isEmpty()) return
        val h = hex(value)
        main.post {
            records += h
            notifyListeners("monitor", JSObject().put("phase", "record").put("data", h))
            // More may follow (its memory): done 4 s after the last one
            main.removeCallbacks(finishLater)
            main.postDelayed(finishLater, 4_000)
        }
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    private fun setClock(g: BluetoothGatt): Boolean {
        val value = timeBytes ?: return false
        val c = g.getService(CURRENT_TIME_SERVICE)?.getCharacteristic(CURRENT_TIME) ?: return false
        if (c.properties and (BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) == 0) return false
        return if (Build.VERSION.SDK_INT >= 33) {
            g.writeCharacteristic(c, value, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == BluetoothGatt.GATT_SUCCESS
        } else {
            c.value = value
            c.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
            g.writeCharacteristic(c)
        }
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    private fun subscribe(g: BluetoothGatt) {
        val m = g.getService(BP_SERVICE)?.getCharacteristic(BP_MEASUREMENT) ?: return finishMonitor("not-a-monitor")
        g.setCharacteristicNotification(m, true)
        val cccd = m.getDescriptor(CCCD) ?: return finishMonitor("not-a-monitor")
        val ok = if (Build.VERSION.SDK_INT >= 33) {
            g.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_INDICATION_VALUE) == BluetoothGatt.GATT_SUCCESS
        } else {
            cccd.value = BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
            g.writeDescriptor(cccd)
        }
        if (!ok) Log.w(TAG, "could not ask for indications")
    }

    private val bondReceiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, intent: Intent) {
            val s = intent.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, BluetoothDevice.ERROR)
            if (s != BluetoothDevice.BOND_BONDED && s != BluetoothDevice.BOND_NONE) return
            runCatching { context.unregisterReceiver(this) }
            pairing = false
            val g = gatt ?: return
            if (s == BluetoothDevice.BOND_BONDED) subscribe(g) else finishMonitor("not-paired")
        }
    }

    @SuppressLint("MissingPermission")
    private fun pair(g: BluetoothGatt) {
        if (pairing) return
        pairing = true
        phase("pairing")
        ContextCompat.registerReceiver(context, bondReceiver, IntentFilter(BluetoothDevice.ACTION_BOND_STATE_CHANGED), ContextCompat.RECEIVER_NOT_EXPORTED)
        g.device.createBond()
    }

    override fun handleOnDestroy() {
        stopScale()
        finishMonitor("closed")
        super.handleOnDestroy()
    }
}
