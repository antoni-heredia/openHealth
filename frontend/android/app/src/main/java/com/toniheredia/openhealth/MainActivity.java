package com.toniheredia.openhealth;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.toniheredia.openhealth.ble.BlePlugin;
import com.toniheredia.openhealth.ble.GattPlugin;
import com.toniheredia.openhealth.health.HealthPlugin;
import com.toniheredia.openhealth.scan.ScanPlugin;
import com.toniheredia.openhealth.share.SharePlugin;
import com.toniheredia.openhealth.update.UpdatePlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The app's own native plugins: registered before the bridge starts
        registerPlugin(BlePlugin.class);
        registerPlugin(GattPlugin.class);
        registerPlugin(HealthPlugin.class);
        registerPlugin(ScanPlugin.class);
        registerPlugin(SharePlugin.class);
        registerPlugin(UpdatePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
