package app.farside.guide;

// Gemini Nano on the phone, for Farside's web code (src/ai/native-nano.ts stands in for Chrome's LanguageModel with it).
// ML Kit's GenAI Prompt API runs the model in Android's AICore: on the device, with no connection once it is there.
// Phones without AICore's Gemini Nano report "unavailable" and the app answers from its own sky and map data instead.

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.common.util.concurrent.FutureCallback;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.common.util.concurrent.MoreExecutors;
import com.google.mlkit.genai.common.DownloadCallback;
import com.google.mlkit.genai.common.FeatureStatus;
import com.google.mlkit.genai.common.GenAiException;
import com.google.mlkit.genai.prompt.GenerateContentRequest;
import com.google.mlkit.genai.prompt.GenerateContentResponse;
import com.google.mlkit.genai.prompt.Generation;
import com.google.mlkit.genai.prompt.SystemInstruction;
import com.google.mlkit.genai.prompt.TextPart;
import com.google.mlkit.genai.prompt.java.GenerativeModelFutures;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

@CapacitorPlugin(name = "GeminiNano")
public class GeminiNanoPlugin extends Plugin {
    private GenerativeModelFutures model;
    private final Map<String, ListenableFuture<GenerateContentResponse>> running = new ConcurrentHashMap<>();
    private ListenableFuture<Void> downloading;

    private GenerativeModelFutures model() {
        if (model == null) model = GenerativeModelFutures.from(Generation.INSTANCE.getClient());
        return model;
    }

    private static String name(int s) {
        switch (s) {
            case FeatureStatus.AVAILABLE: return "available";
            case FeatureStatus.DOWNLOADABLE: return "downloadable";
            case FeatureStatus.DOWNLOADING: return "downloading";
            default: return "unavailable";
        }
    }

    private <T> void then(ListenableFuture<T> f, PluginCall call, java.util.function.Consumer<T> ok) {
        Futures.addCallback(f, new FutureCallback<T>() {
            @Override public void onSuccess(T v) { ok.accept(v); }
            @Override public void onFailure(Throwable t) { call.reject(t.getMessage() == null ? t.toString() : t.getMessage()); }
        }, MoreExecutors.directExecutor());
    }

    @PluginMethod
    public void status(PluginCall call) {
        try {
            then(model().checkStatus(), call, (s) -> { JSObject r = new JSObject(); r.put("status", name(s)); call.resolve(r); });
        } catch (Throwable t) {
            // no AICore, an old Android, a device ML Kit doesn't support: simply not available here
            JSObject r = new JSObject(); r.put("status", "unavailable"); call.resolve(r);
        }
    }

    @PluginMethod
    public void download(PluginCall call) {
        final long[] total = {0};
        if (downloading == null) {
            downloading = model().download(new DownloadCallback() {
                @Override public void onDownloadStarted(long bytes) { total[0] = bytes; tell(0, bytes, false, null); }
                @Override public void onDownloadProgress(long bytes) { tell(bytes, total[0], false, null); }
                @Override public void onDownloadCompleted() { tell(total[0], total[0], true, null); }
                @Override public void onDownloadFailed(GenAiException e) { tell(0, total[0], true, e.getMessage()); }
            });
        }
        then(downloading, call, (v) -> { downloading = null; call.resolve(); });
        Futures.addCallback(downloading, new FutureCallback<Void>() {
            @Override public void onSuccess(Void v) { downloading = null; }
            @Override public void onFailure(Throwable t) { downloading = null; }
        }, MoreExecutors.directExecutor());
    }

    private void tell(long bytes, long total, boolean done, String error) {
        JSObject e = new JSObject();
        e.put("bytes", bytes); e.put("total", total); e.put("done", done);
        if (error != null) e.put("error", error);
        notifyListeners("download", e);
    }

    @PluginMethod
    public void warmup(PluginCall call) {
        then(model().warmup(), call, (v) -> call.resolve());
    }

    @PluginMethod
    public void generate(PluginCall call) {
        final String id = call.getString("id", "");
        final String system = call.getString("system", "");
        final String prompt = call.getString("prompt", "");
        final boolean stream = Boolean.TRUE.equals(call.getBoolean("stream", false));
        GenerateContentRequest.Builder b = system.isEmpty()
            ? new GenerateContentRequest.Builder(new TextPart(prompt))
            : new GenerateContentRequest.Builder(new SystemInstruction(system), new TextPart(prompt));
        Double temperature = call.getDouble("temperature");
        if (temperature != null) b.setTemperature(temperature.floatValue());
        Integer topK = call.getInt("topK");
        if (topK != null) b.setTopK(topK);
        Integer max = call.getInt("maxOutputTokens");
        if (max != null) b.setMaxOutputTokens(max);
        GenerateContentRequest req = b.build();
        ListenableFuture<GenerateContentResponse> f = stream
            ? model().generateContent(req, (text) -> { JSObject e = new JSObject(); e.put("id", id); e.put("text", text); notifyListeners("chunk", e); })
            : model().generateContent(req);
        running.put(id, f);
        Futures.addCallback(f, new FutureCallback<GenerateContentResponse>() {
            @Override public void onSuccess(GenerateContentResponse r) {
                running.remove(id);
                String text = r.getCandidates().isEmpty() ? "" : r.getCandidates().get(0).getText();
                JSObject o = new JSObject(); o.put("text", text == null ? "" : text); call.resolve(o);
            }
            @Override public void onFailure(Throwable t) {
                running.remove(id);
                call.reject(t.getMessage() == null ? t.toString() : t.getMessage());
            }
        }, MoreExecutors.directExecutor());
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        ListenableFuture<GenerateContentResponse> f = running.remove(call.getString("id", ""));
        if (f != null) f.cancel(true);
        call.resolve();
    }
}
