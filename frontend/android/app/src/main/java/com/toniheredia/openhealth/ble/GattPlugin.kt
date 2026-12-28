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
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.toniheredia.openhealth.ble.GattQueue.Kind
import com.toniheredia.openhealth.ble.GattQueue.Op
import java.util.UUID

/**
 * A plain Bluetooth radio for the bands: look around, connect to one device, subscribe, read and write. It knows no brand
 * and reads no byte: what they mean is in core/bands (docs/BANDS.md), so a new band needs no change here.
 *
 * One connection at a time, only while the app is open. The scale, the blood-pressure monitor and the ECG have their own
 * (BlePlugin).
 */
@CapacitorPlugin(
    name = "Gatt",
    permissions = [Permission(alias = "bluetooth", strings = [Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT])],
)
class GattPlugin : Plugin() {
    private companion object {
        const val OP_MS = 10_000L
        const val MTU_MS = 3_000L
    }

    private val main = Handler(Looper.getMainLooper())
    private val adapter by lazy { context.getSystemService(BluetoothManager::class.java)?.adapter }

    private fun ready(call: PluginCall): Boolean {
        if (getPermissionState("bluetooth") != PermissionState.GRANTED) { call.reject("permission", "permission"); return false }
        if (adapter?.isEnabled != true) { call.reject("bluetooth-off", "bluetooth-off"); return false }
        return true
    }

    // ---------- Looking around ----------

    private var scanning = false
    private val seen = HashMap<String, String>()
    private val stopLater = Runnable { endScan(null) }

    private val scanCallback = object : ScanCallback() {
        @SuppressLint("MissingPermission")
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            val name = result.scanRecord?.deviceName ?: runCatching { result.device.name }.getOrNull() ?: ""
            main.post {
                // Each device once, and again if its name comes later (it may be in the scan response only)
                val before = seen[result.device.address]
                if (!scanning || (before != null && (name.isEmpty() || name == before))) return@post
                seen[result.device.address] = name
                val services = JSArray()
                result.scanRecord?.serviceUuids?.forEach { services.put(it.uuid.toString()) }
                notifyListeners("found", JSObject().put("address", result.device.address).put("name", name).put("rssi", result.rssi).put("services", services))
            }
        }

        override fun onScanFailed(errorCode: Int) { main.post { endScan("scan-failed") } }
    }

    /** { seconds = 15 }: "found" { address, name, rssi, services } for each device, then "scanned" { problem? }. */
    @SuppressLint("MissingPermission")
    @PluginMethod
    fun scan(call: PluginCall) {
        if (!ready(call)) return
        main.post {
            endScan(null)
            val scanner = adapter?.bluetoothLeScanner ?: return@post call.reject("bluetooth-off", "bluetooth-off")
            seen.clear()
            scanning = true
            try {
                scanner.startScan(null, ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), scanCallback)
            } catch (e: Exception) {
                scanning = false
                return@post call.reject("scan-failed", "scan-failed")
            }
            main.postDelayed(stopLater, (call.getInt("seconds") ?: 15) * 1000L)
            call.resolve()
        }
    }

    @PluginMethod
    fun stopScan(call: PluginCall) { main.post { endScan(null); call.resolve() } }

    @SuppressLint("MissingPermission")
    private fun endScan(problem: String?) {
        main.removeCallbacks(stopLater)
        if (!scanning) return
        scanning = false
        runCatching { adapter?.bluetoothLeScanner?.stopScan(scanCallback) }
        notifyListeners("scanned", JSObject().apply { if (problem != null) put("problem", problem) })
    }

    // ---------- One connection ----------

    private var gatt: BluetoothGatt? = null
    private var connecting: PluginCall? = null
    private var mtu = 23
    private val giveUp = Runnable { close("timeout", -1) }
    private val queue = GattQueue { ms, run ->
        val r = Runnable { run() }
        main.postDelayed(r, ms);
        { main.removeCallbacks(r) }
    }

    /**
     * { address, mtu = 247 (0, not asked for), seconds = 20 } → { address, name, mtu, services: [{ uuid, chars: [uuid…] }] }.
     * Then "notify" { char, data } from what is subscribed to, and "gone" { status } when it hangs up.
     */
    @SuppressLint("MissingPermission")
    @PluginMethod
    fun connect(call: PluginCall) {
        if (!ready(call)) return
        val address = call.getString("address")
        val device = runCatching { adapter?.getRemoteDevice(address) }.getOrNull() ?: return call.reject("bad-address", "bad-address")
        main.post {
            close("cancelled", -1)
            connecting = call
            mtu = 23
            main.postDelayed(giveUp, (call.getInt("seconds") ?: 20) * 1000L)
            gatt = device.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE) ?: return@post close("failed", -1)
        }
    }

    @PluginMethod
    fun disconnect(call: PluginCall) { main.post { close("closed", -1); call.resolve() } }

    /** { char }: its notifications (or indications) arrive as "notify" from here on. */
    @PluginMethod
    fun subscribe(call: PluginCall) = operation(call, Kind.SUBSCRIBE) { g, c -> startSubscribe(g, c) }

    /** { char } → { data: hex } */
    @SuppressLint("MissingPermission")
    @PluginMethod
    fun read(call: PluginCall) = operation(call, Kind.READ) { g, c -> g.readCharacteristic(c) }

    /** { char, data: hex }: with or without an answer from the device, as the characteristic says it is written. */
    @PluginMethod
    fun write(call: PluginCall) {
        val data = call.getString("data")?.takeIf { s -> s.isNotEmpty() && s.length % 2 == 0 && s.all { it.isDigit() || it in 'a'..'f' } }?.let(BlePlugin::bytes)
            ?: return call.reject("bad-data", "bad-data")
        operation(call, Kind.WRITE) { g, c -> startWrite(g, c, data) }
    }

    private fun operation(call: PluginCall, kind: Kind, start: (BluetoothGatt, BluetoothGattCharacteristic) -> Boolean) {
        val uuid = runCatching { UUID.fromString(call.getString("char")) }.getOrNull() ?: return call.reject("bad-char", "bad-char")
        main.post {
            val g = gatt
            if (g == null || connecting != null) return@post call.reject("disconnected", "disconnected")
            val c = g.services.firstNotNullOfOrNull { it.getCharacteristic(uuid) } ?: return@post call.reject("no-char", "no-char")
            queue.add(Op(kind, uuid.toString(), OP_MS, { start(g, c) }) { problem, data ->
                if (problem == null) call.resolve(JSObject().apply { if (data != null) put("data", BlePlugin.hex(data)) })
                else call.reject(problem, problem)
                // Android keeps waiting for it and would take nothing else: this connection is of no more use
                if (problem == "timeout") main.post { if (gatt === g) close("timeout", -1) }
            })
        }
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    private fun startSubscribe(g: BluetoothGatt, c: BluetoothGattCharacteristic): Boolean {
        val cccd = c.getDescriptor(BlePlugin.CCCD) ?: return false
        if (!g.setCharacteristicNotification(c, true)) return false
        val notifies = c.properties and BluetoothGattCharacteristic.PROPERTY_NOTIFY != 0
        val value = if (notifies) BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE else BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
        if (Build.VERSION.SDK_INT >= 33) return g.writeDescriptor(cccd, value) == BluetoothGatt.GATT_SUCCESS
        cccd.value = value
        return g.writeDescriptor(cccd)
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    private fun startWrite(g: BluetoothGatt, c: BluetoothGattCharacteristic, data: ByteArray): Boolean {
        if (Build.VERSION.SDK_INT >= 33) return g.writeCharacteristic(c, data, c.writeType) == BluetoothGatt.GATT_SUCCESS
        c.value = data
        return g.writeCharacteristic(c)
    }

    @SuppressLint("MissingPermission")
    private fun close(problem: String, status: Int) {
        main.removeCallbacks(giveUp)
        val g = gatt
        val call = connecting
        gatt = null
        connecting = null
        queue.clear("disconnected")
        runCatching { g?.disconnect() }
        runCatching { g?.close() }
        call?.reject(problem, problem)
        if (g != null && call == null) notifyListeners("gone", JSObject().put("status", status))
    }

    @SuppressLint("MissingPermission")
    private fun discover(g: BluetoothGatt) {
        queue.add(Op(Kind.DISCOVER, "", OP_MS, { g.discoverServices() }) { problem, _ ->
            if (problem == "disconnected") return@Op
            val call = connecting
            if (problem != null || call == null) {
                main.post { if (gatt === g) close(problem ?: "failed", -1) }
                return@Op
            }
            main.removeCallbacks(giveUp)
            connecting = null
            val services = JSArray()
            g.services.forEach { s ->
                val chars = JSArray()
                s.characteristics.forEach { chars.put(it.uuid.toString()) }
                services.put(JSObject().put("uuid", s.uuid.toString()).put("chars", chars))
            }
            val name = runCatching { g.device.name }.getOrNull() ?: ""
            call.resolve(JSObject().put("address", g.device.address).put("name", name).put("mtu", mtu).put("services", services))
        })
    }

    private val callback = object : BluetoothGattCallback() {
        /** On the main thread, and only if it is still this connection. */
        private fun on(g: BluetoothGatt, f: () -> Unit) { main.post { if (g === gatt) f() } }

        @SuppressLint("MissingPermission")
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) = on(g) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                val want = connecting?.getInt("mtu") ?: 247
                if (want > 23) queue.add(Op(Kind.MTU, "", MTU_MS, { g.requestMtu(want) }) { _, _ -> })
                discover(g)
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) close("disconnected", status)
        }

        override fun onMtuChanged(g: BluetoothGatt, value: Int, status: Int) = on(g) {
            if (status == BluetoothGatt.GATT_SUCCESS) mtu = value
            queue.answered(Kind.MTU, "", status == BluetoothGatt.GATT_SUCCESS)
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) = on(g) {
            queue.answered(Kind.DISCOVER, "", status == BluetoothGatt.GATT_SUCCESS)
        }

        override fun onDescriptorWrite(g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int) = on(g) {
            queue.answered(Kind.SUBSCRIBE, d.characteristic.uuid.toString(), status == BluetoothGatt.GATT_SUCCESS)
        }

        override fun onCharacteristicWrite(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) = on(g) {
            queue.answered(Kind.WRITE, c.uuid.toString(), status == BluetoothGatt.GATT_SUCCESS)
        }

        override fun onCharacteristicRead(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray, status: Int) = didRead(g, c, value.copyOf(), status)

        @Deprecated("Android 12 and below")
        @Suppress("DEPRECATION")
        override fun onCharacteristicRead(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) {
            if (Build.VERSION.SDK_INT < 33) didRead(g, c, c.value?.copyOf() ?: ByteArray(0), status)
        }

        private fun didRead(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray, status: Int) = on(g) {
            queue.answered(Kind.READ, c.uuid.toString(), status == BluetoothGatt.GATT_SUCCESS, value)
        }

        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray) = changed(g, c, value.copyOf())

        @Deprecated("Android 12 and below")
        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic) {
            if (Build.VERSION.SDK_INT < 33) changed(g, c, c.value?.copyOf() ?: ByteArray(0))
        }

        private fun changed(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray) = on(g) {
            notifyListeners("notify", JSObject().put("char", c.uuid.toString()).put("data", BlePlugin.hex(value)))
        }
    }

    override fun handleOnDestroy() {
        endScan(null)
        close("closed", -1)
        super.handleOnDestroy()
    }
}
