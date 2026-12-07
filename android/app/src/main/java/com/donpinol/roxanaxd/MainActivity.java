package com.donpinol.roxanaxd;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.Locale;

/** Pantalla nativa de Roxy Personal: le escribís o le hablás y Roxy responde (también hablando). */
public class MainActivity extends Activity {
    private static final String KEY_LOG = "log";
    private static final int PEDIR_MIC = 11;

    private TextView log;
    private TextView estado;
    private ScrollView scroll;
    private EditText input;
    private Button mic;
    private Button voz;

    private SpeechRecognizer oidor;
    private TextToSpeech habla;
    private boolean hablaLista = false;
    private boolean hablar = true;
    private boolean escuchando = false;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        int pad = (int) (16 * getResources().getDisplayMetrics().density);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(pad, pad * 2, pad, pad);

        TextView title = new TextView(this);
        title.setText("Roxy Personal");
        title.setTextColor(Color.WHITE);
        title.setTextSize(22);
        root.addView(title);

        estado = new TextView(this);
        Intent in = getIntent();
        boolean asistente = in != null && Intent.ACTION_ASSIST.equals(in.getAction());
        estado.setText(asistente ? "Modo asistente" : "Escribime o tocá el micrófono");
        estado.setTextColor(0xFFB9B0D8);
        estado.setTextSize(13);
        root.addView(estado);

        scroll = new ScrollView(this);
        log = new TextView(this);
        log.setTextColor(Color.WHITE);
        log.setTextSize(16);
        log.setPadding(0, pad, 0, pad);
        log.setText(state != null && state.getString(KEY_LOG) != null
                ? state.getString(KEY_LOG)
                : "Roxy: Hola. Preguntame la hora, la fecha o una cuenta, por ejemplo: ¿Cuánto es dos más tres?\n\n");
        scroll.addView(log);
        root.addView(scroll, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        LinearLayout botones = new LinearLayout(this);
        botones.setOrientation(LinearLayout.HORIZONTAL);
        botones.setGravity(Gravity.CENTER_VERTICAL);
        mic = new Button(this);
        mic.setText("Hablar");
        voz = new Button(this);
        voz.setText("Voz: sí");
        botones.addView(mic, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        botones.addView(voz, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        root.addView(botones);

        LinearLayout fila = new LinearLayout(this);
        fila.setOrientation(LinearLayout.HORIZONTAL);
        fila.setGravity(Gravity.CENTER_VERTICAL);
        input = new EditText(this);
        input.setHint("Escribí acá");
        input.setHintTextColor(0xFF8F86B3);
        input.setTextColor(Color.WHITE);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        input.setImeOptions(EditorInfo.IME_ACTION_SEND);
        input.setSingleLine(true);
        fila.addView(input, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        Button send = new Button(this);
        send.setText("Enviar");
        fila.addView(send);
        root.addView(fila);

        send.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { enviar(input.getText().toString()); }
        });
        input.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            @Override public boolean onEditorAction(TextView v, int actionId, KeyEvent event) {
                if (actionId == EditorInfo.IME_ACTION_SEND || actionId == EditorInfo.IME_NULL) {
                    enviar(input.getText().toString());
                    return true;
                }
                return false;
            }
        });
        mic.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { alternarEscucha(); }
        });
        voz.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                hablar = !hablar;
                voz.setText(hablar ? "Voz: sí" : "Voz: no");
                if (!hablar && hablaLista) habla.stop();
            }
        });

        setContentView(root);

        habla = new TextToSpeech(this, new TextToSpeech.OnInitListener() {
            @Override public void onInit(int status) {
                if (status != TextToSpeech.SUCCESS) return;
                int r = habla.setLanguage(Locale.forLanguageTag("es-419"));
                if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
                    r = habla.setLanguage(new Locale("es"));
                }
                hablaLista = r != TextToSpeech.LANG_MISSING_DATA && r != TextToSpeech.LANG_NOT_SUPPORTED;
            }
        });
    }

    private void alternarEscucha() {
        if (escuchando) {
            if (oidor != null) oidor.stopListening();
            return;
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, PEDIR_MIC);
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            Toast.makeText(this, "Este teléfono no tiene reconocimiento de voz disponible.", Toast.LENGTH_LONG).show();
            return;
        }
        if (habla != null && hablaLista) habla.stop();
        if (oidor == null) {
            oidor = SpeechRecognizer.createSpeechRecognizer(this);
            oidor.setRecognitionListener(new RecognitionListener() {
                @Override public void onReadyForSpeech(Bundle p) { estado.setText("Te escucho…"); }
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float v) {}
                @Override public void onBufferReceived(byte[] b) {}
                @Override public void onEndOfSpeech() { estado.setText("Pensando…"); }
                @Override public void onError(int error) {
                    escuchando = false;
                    mic.setText("Hablar");
                    estado.setText("No te escuché bien. Probá otra vez.");
                }
                @Override public void onResults(Bundle r) {
                    escuchando = false;
                    mic.setText("Hablar");
                    estado.setText("Escribime o tocá el micrófono");
                    ArrayList<String> t = r.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (t != null && !t.isEmpty()) enviar(t.get(0));
                }
                @Override public void onPartialResults(Bundle p) {}
                @Override public void onEvent(int type, Bundle p) {}
            });
        }
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "es-419");
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        escuchando = true;
        mic.setText("Parar");
        oidor.startListening(i);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permisos, int[] res) {
        super.onRequestPermissionsResult(code, permisos, res);
        if (code == PEDIR_MIC && res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) {
            alternarEscucha();
        } else if (code == PEDIR_MIC) {
            estado.setText("Sin permiso de micrófono: podés escribirme.");
        }
    }

    private void enviar(String texto) {
        String q = texto == null ? "" : texto.trim();
        if (q.isEmpty()) return;
        String r = RoxyOrders.answer(q);
        log.append("Vos: " + q + "\nRoxy: " + r + "\n\n");
        input.setText("");
        scroll.post(new Runnable() {
            @Override public void run() { scroll.fullScroll(View.FOCUS_DOWN); }
        });
        if (hablar && hablaLista) habla.speak(r, TextToSpeech.QUEUE_FLUSH, null, "roxy");
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putString(KEY_LOG, log.getText().toString());
    }

    @Override
    protected void onDestroy() {
        if (oidor != null) oidor.destroy();
        if (habla != null) { habla.stop(); habla.shutdown(); }
        super.onDestroy();
    }
}
