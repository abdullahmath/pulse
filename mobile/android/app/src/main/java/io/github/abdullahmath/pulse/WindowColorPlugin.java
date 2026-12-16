package io.github.abdullahmath.pulse;

import android.graphics.Color;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Paints the window behind the status and navigation bars in the page's background colour. It shows only on
 * WebViews older than 140: Capacitor then lays the page out between the bars instead of behind them, and the
 * strips would keep the launch theme's colour on the dark measuring screen or when the app's theme differs.
 */
@CapacitorPlugin(name = "WindowColor")
public class WindowColorPlugin extends Plugin {

    @PluginMethod
    public void set(PluginCall call) {
        int color;
        try {
            color = Color.parseColor(call.getString("color", ""));
        } catch (IllegalArgumentException e) {
            call.reject("Expected a colour like #0d1514");
            return;
        }
        getActivity().runOnUiThread(() -> getActivity().getWindow().getDecorView().setBackgroundColor(color));
        call.resolve();
    }
}
