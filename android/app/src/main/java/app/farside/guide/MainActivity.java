package app.farside.guide;

import com.getcapacitor.BridgeActivity;

import android.os.Bundle;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(GeminiNanoPlugin.class); // Gemini Nano on the device, for the guide (src/ai/native-nano.ts)
        super.onCreate(savedInstanceState);
    }
}
