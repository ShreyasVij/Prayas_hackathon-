package com.prayas.minor;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(Esp32TcpPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
