package com.lxwkm.datacenter;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        handleShare(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShare(intent);
    }

    private void handleShare(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (text == null || text.length() == 0) return;
        String target = Uri.parse("https://datacenter.lxwkm.com/").buildUpon()
            .appendQueryParameter("share_text", text.toString()).build().toString();
        getBridge().getWebView().post(() -> getBridge().getWebView().loadUrl(target));
        intent.removeExtra(Intent.EXTRA_TEXT);
    }
}
