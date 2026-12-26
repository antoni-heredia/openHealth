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
 * - The openHealth ECG device (firmware/ecg, docs/ECG_BLE.md) is connected to and stays so: its status, its trace's
 *   packets and its pulse arrive as "ecg" events, commands go to its control characteristic. core/ecgBle.ts reads them.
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
        val HRS: UUID = uuid16("180d")
        val HRM: UUID = uuid16("2a37")
        private fun ecgUuid(n: String) = UUID.fromString("efef$n-9b23-4ec0-afdc-55157cb87819")
        val ECG_SERVICE: UUID = ecgUuid("0001")
        val ECG_INFO: UUID = ecgUuid("0002")
        val ECG_CONTROL: UUID = ecgUuid("0003")
        val ECG_STATUS: UUID = ecgUuid("0004")
        val ECG_DATA: UUID = ecgUuid("0005")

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

    // ---------- The ECG device: connected while its screen is open ----------

    private var ecgCall: PluginCall? = null       // connectEcg, until it is ready
    private var ecgGatt: BluetoothGatt? = null
    private var ecgReady = false
    private var ecgInfo = ""
    private var ecgStatus = ""
    private val ecgOps = ArrayDeque<(BluetoothGatt) -> Boolean>()  // one GATT operation at a time, as Android wants
    private var ecgOpRunning = false
    private val ecgWrites = ArrayDeque<PluginCall>()               // commands waiting for their write's answer
    private val ecgGiveUp = Runnable { closeEcg(if (ecgGatt == null) "not-found" else "no-answer") }

    private fun ecgEvent(kind: String, data: ByteArray? = null) {
        val o = JSObject().put("kind", kind)
        if (data != null) o.put("data", hex(data))
        notifyListeners("ecg", o)
    }

    private val ecgScan = object : ScanCallback() {
        @SuppressLint("MissingPermission")
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            if (ecgGatt != null || ecgCall == null) return
            runCatching { adapter?.bluetoothLeScanner?.stopScan(this) }
            ecgEvent("connecting")
            ecgGatt = result.device.connectGatt(context, false, ecgCallback, BluetoothDevice.TRANSPORT_LE)
        }

        override fun onScanFailed(errorCode: Int) { closeEcg("scan-failed") }
    }

    /**
     * { address?, seconds = 20 } → { address, name, info, status } (hex of the Info and Status characteristics). Without
     * an address it takes the first ECG device that shows up. Then "ecg" events: { kind: 'status' | 'data' | 'hr', data }
     * and { kind: 'disconnected' }.
     */
    @SuppressLint("MissingPermission")
    @PluginMethod
    fun connectEcg(call: PluginCall) {
        if (!ready(call)) return
        closeEcg(null)
        ecgCall = call
        main.postDelayed(ecgGiveUp, (call.getInt("seconds") ?: 20) * 1000L)
        val address = call.getString("address")
        if (address != null) {
            val device = runCatching { adapter?.getRemoteDevice(address) }.getOrNull() ?: return closeEcg("bad-address")
            ecgEvent("connecting")
            ecgGatt = device.connectGatt(context, false, ecgCallback, BluetoothDevice.TRANSPORT_LE)
        } else {
            ecgEvent("searching")
            val filter = ScanFilter.Builder().setServiceUuid(ParcelUuid(ECG_SERVICE)).build()
            adapter?.bluetoothLeScanner?.startScan(listOf(filter), ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), ecgScan)
                ?: return closeEcg("bluetooth-off")
        }
    }

    /** { data: hex } written to its control characteristic; answers once the device took it. */
    @PluginMethod
    fun ecgCommand(call: PluginCall) {
        val g = ecgGatt
        val data = call.getString("data")?.takeIf { it.length % 2 == 0 && it.isNotEmpty() }?.let(::bytes)
        if (g == null || !ecgReady) return call.reject("not-connected", "not-connected")
        if (data == null) return call.reject("bad-data", "bad-data")
        ecgWrites.addLast(call)
        queueEcg { writeChar(it, ECG_CONTROL, data) }
    }

    @PluginMethod
    fun disconnectEcg(call: PluginCall) { closeEcg("closed"); call.resolve() }

    @SuppressLint("MissingPermission")
    private fun closeEcg(problem: String?) {
        main.removeCallbacks(ecgGiveUp)
        runCatching { adapter?.bluetoothLeScanner?.stopScan(ecgScan) }
        val g = ecgGatt
        ecgGatt = null
        val wasReady = ecgReady
        ecgReady = false
        ecgOps.clear(); ecgOpRunning = false
        while (ecgWrites.isNotEmpty()) ecgWrites.removeFirst().reject("disconnected", "disconnected")
        runCatching { g?.disconnect() }
        runCatching { g?.close() }
        ecgCall?.let { val p = problem ?: "cancelled"; it.reject(p, p) }
        ecgCall = null
        if (wasReady) ecgEvent("disconnected")
    }

    private fun queueEcg(op: (BluetoothGatt) -> Boolean) {
        ecgOps.addLast(op)
        if (!ecgOpRunning) nextEcg()
    }

    private fun nextEcg() {
        val g = ecgGatt ?: return
        while (ecgOps.isNotEmpty()) {
            val op = ecgOps.removeFirst()
            if (op(g)) { ecgOpRunning = true; return }
            // It couldn't start (missing characteristic, a refusal): the next one
            if (ecgWrites.isNotEmpty() && ecgReady) ecgWrites.removeFirst().reject("write-failed", "write-failed")
        }
        ecgOpRunning = false
        // The setup is done: answer connectEcg
        val call = ecgCall ?: return
        if (ecgReady) return
        ecgReady = true
        main.removeCallbacks(ecgGiveUp)
        ecgCall = null
        val name = runCatching { g.device.name }.getOrNull() ?: ""
        call.resolve(JSObject().put("address", g.device.address).put("name", name).put("info", ecgInfo).put("status", ecgStatus))
    }

    private fun ecgOpDone() = main.post { ecgOpRunning = false; nextEcg() }

    @SuppressLint("MissingPermission")
    private fun readChar(g: BluetoothGatt, uuid: UUID): Boolean {
        val c = g.getService(ECG_SERVICE)?.getCharacteristic(uuid) ?: return false
        return g.readCharacteristic(c)
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    private fun writeChar(g: BluetoothGatt, uuid: UUID, value: ByteArray): Boolean {
        val c = g.getService(ECG_SERVICE)?.getCharacteristic(uuid) ?: return false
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
    private fun notifyOn(g: BluetoothGatt, service: UUID, uuid: UUID): Boolean {
        val c = g.getService(service)?.getCharacteristic(uuid) ?: return false
        g.setCharacteristicNotification(c, true)
        val cccd = c.getDescriptor(CCCD) ?: return false
        return if (Build.VERSION.SDK_INT >= 33) {
            g.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) == BluetoothGatt.GATT_SUCCESS
        } else {
            cccd.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
            g.writeDescriptor(cccd)
        }
    }

    private val ecgCallback = object : BluetoothGattCallback() {
        @SuppressLint("MissingPermission")
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            if (g !== ecgGatt) return
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                main.post {
                    ecgEvent("connected")
                    // Fast and big: a strip is 1000 bytes a second
                    g.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH)
                    if (!g.requestMtu(247)) g.discoverServices()
                }
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                main.post { closeEcg("disconnected") }
            }
        }

        @SuppressLint("MissingPermission")
        override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) {
            if (g === ecgGatt) main.post { g.discoverServices() }
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            if (g !== ecgGatt) return
            if (g.getService(ECG_SERVICE) == null) { main.post { closeEcg("not-an-ecg") }; return }
            main.post {
                queueEcg { readChar(it, ECG_INFO) }
                queueEcg { notifyOn(it, ECG_SERVICE, ECG_STATUS) }
                queueEcg { notifyOn(it, ECG_SERVICE, ECG_DATA) }
                queueEcg { notifyOn(it, HRS, HRM) }
                queueEcg { readChar(it, ECG_STATUS) }
            }
        }

        override fun onCharacteristicRead(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray, status: Int) = read(c, value)

        @Deprecated("Android 12 and below")
        @Suppress("DEPRECATION")
        override fun onCharacteristicRead(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) {
            if (Build.VERSION.SDK_INT < 33) read(c, c.value ?: ByteArray(0))
        }

        private fun read(c: BluetoothGattCharacteristic, value: ByteArray) {
            main.post {
                if (c.uuid == ECG_INFO) ecgInfo = hex(value)
                if (c.uuid == ECG_STATUS) ecgStatus = hex(value)
            }
            ecgOpDone()
        }

        override fun onDescriptorWrite(g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int) {
            if (g === ecgGatt) ecgOpDone()
        }

        override fun onCharacteristicWrite(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) {
            if (g !== ecgGatt) return
            main.post {
                val call = if (c.uuid == ECG_CONTROL && ecgWrites.isNotEmpty()) ecgWrites.removeFirst() else null
                if (status == BluetoothGatt.GATT_SUCCESS) call?.resolve() else call?.reject("write-failed", "write-failed")
            }
            ecgOpDone()
        }

        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray) = changed(c, value)

        @Deprecated("Android 12 and below")
        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic) {
            if (Build.VERSION.SDK_INT < 33) changed(c, c.value ?: ByteArray(0))
        }

        private fun changed(c: BluetoothGattCharacteristic, value: ByteArray) {
            val kind = when (c.uuid) { ECG_DATA -> "data"; ECG_STATUS -> "status"; HRM -> "hr"; else -> return }
            val copy = value.copyOf()
            main.post {
                if (kind == "status") ecgStatus = hex(copy)
                ecgEvent(kind, copy)
            }
        }
    }

    override fun handleOnDestroy() {
        stopScale()
        finishMonitor("closed")
        closeEcg("closed")
        super.handleOnDestroy()
    }
}
