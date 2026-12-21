package com.toniheredia.openhealth;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.toniheredia.openhealth.ble.BlePlugin;
import com.toniheredia.openhealth.health.HealthPlugin;
import com.toniheredia.openhealth.scan.ScanPlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The app's own native plugins: registered before the bridge starts
        registerPlugin(BlePlugin.class);
        registerPlugin(HealthPlugin.class);
        registerPlugin(ScanPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
