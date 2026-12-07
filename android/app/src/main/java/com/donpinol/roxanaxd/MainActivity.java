package com.donpinol.roxanaxd;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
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

/** Pantalla nativa de Roxy Personal: escribís y Roxy responde con órdenes locales. Sin red. */
public class MainActivity extends Activity {
    private static final String KEY_LOG = "log";

    private TextView log;
    private ScrollView scroll;
    private EditText input;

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

        TextView sub = new TextView(this);
        Intent in = getIntent();
        boolean asistente = in != null && Intent.ACTION_ASSIST.equals(in.getAction());
        sub.setText(asistente ? "Modo asistente · sin conexión en línea" : "Sin conexión en línea · puente apagado");
        sub.setTextColor(0xFFB9B0D8);
        sub.setTextSize(13);
        root.addView(sub);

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
            @Override public void onClick(View v) { enviar(); }
        });
        input.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            @Override public boolean onEditorAction(TextView v, int actionId, KeyEvent event) {
                if (actionId == EditorInfo.IME_ACTION_SEND || actionId == EditorInfo.IME_NULL) {
                    enviar();
                    return true;
                }
                return false;
            }
        });

        setContentView(root);
    }

    private void enviar() {
        String q = input.getText().toString().trim();
        if (q.isEmpty()) return;
        log.append("Vos: " + q + "\nRoxy: " + RoxyOrders.answer(q) + "\n\n");
        input.setText("");
        scroll.post(new Runnable() {
            @Override public void run() { scroll.fullScroll(View.FOCUS_DOWN); }
        });
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putString(KEY_LOG, log.getText().toString());
    }
}
