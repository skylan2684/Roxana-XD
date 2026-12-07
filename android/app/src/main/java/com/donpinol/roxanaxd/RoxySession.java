package com.donpinol.roxanaxd;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.service.voice.VoiceInteractionSession;

/** Cuando el usuario invoca al asistente, abre la pantalla de Roxy. */
public class RoxySession extends VoiceInteractionSession {
    public RoxySession(Context context) {
        super(context);
    }

    @Override
    public void onShow(Bundle args, int showFlags) {
        super.onShow(args, showFlags);
        try {
            Intent i = new Intent(getContext(), MainActivity.class)
                    .setAction(Intent.ACTION_ASSIST)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startAssistantActivity(i);
        } catch (RuntimeException e) {
            hide();
        }
    }
}
