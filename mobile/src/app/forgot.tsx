import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { C, ui } from '../components/social/ui';
import { api } from '../lib/api';

/** Forgot password: a 6-digit code goes to the account's verified email (sent with Brevo). */
export default function Forgot() {
  const params = useLocalSearchParams<{ login?: string }>();
  const [login, setLogin] = useState(params.login ?? '');
  const [step, setStep] = useState<'ask' | 'code' | 'done'>('ask');
  const [code, setCode] = useState('');
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const ask = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api.forgotPassword(login.trim());
      setMsg(r.message);
      setStep('code');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not send'); } finally { setBusy(false); }
  };
  const reset = async () => {
    if (pass !== pass2) { setError("Passwords don't match."); return; }
    setBusy(true); setError(null);
    try {
      const r = await api.resetPassword(login.trim(), code.trim(), pass);
      setMsg(r.message);
      setStep('done');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not reset'); } finally { setBusy(false); }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.navy }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Text style={ui.h1}>Reset your password</Text>
          {step === 'ask' && (
            <>
              <Text style={[ui.muted, styles.p]}>
                Enter your username or email. If the account has a verified email, we’ll send a 6-digit code to it.
              </Text>
              <TextInput style={ui.input} value={login} onChangeText={setLogin} placeholder="Username or email" autoCapitalize="none" autoCorrect={false} />
              <Pressable style={[ui.btn, styles.mt, (!login.trim() || busy) && styles.off]} onPress={ask} disabled={!login.trim() || busy}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={ui.btnText}>Send code</Text>}
              </Pressable>
              <Text style={[ui.muted, styles.small]}>
                No verified email on your account? Ask the ground admin to reset it, then add your email in Me → Account.
              </Text>
            </>
          )}
          {step === 'code' && (
            <>
              <Text style={[ui.muted, styles.p]}>{msg} It can take a minute; check spam too. The code works for 15 minutes.</Text>
              <TextInput style={[ui.input, styles.code]} value={code} onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456" keyboardType="number-pad" maxLength={6} />
              <TextInput style={[ui.input, styles.mt]} value={pass} onChangeText={setPass} placeholder="New password (8+ characters)" secureTextEntry autoCapitalize="none" />
              <TextInput style={[ui.input, styles.mt]} value={pass2} onChangeText={setPass2} placeholder="Confirm new password" secureTextEntry autoCapitalize="none" />
              <Pressable style={[ui.btn, styles.mt, (code.length !== 6 || pass.length < 8 || busy) && styles.off]} onPress={reset}
                disabled={code.length !== 6 || pass.length < 8 || busy}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={ui.btnText}>Change password</Text>}
              </Pressable>
              <Pressable onPress={ask} disabled={busy} style={styles.mt}><Text style={styles.link}>Send a new code</Text></Pressable>
            </>
          )}
          {step === 'done' && (
            <>
              <Text style={[styles.p, { color: C.green, fontWeight: '700' }]}>{msg}</Text>
              <Pressable style={[ui.btn, styles.mt]} onPress={() => router.back()}><Text style={ui.btnText}>Back to log in</Text></Pressable>
            </>
          )}
          {!!error && <Text style={ui.error}>{error}</Text>}
          {step !== 'done' && <Pressable onPress={() => router.back()} style={styles.mt}><Text style={[ui.muted, { textAlign: 'center' }]}>Back to log in</Text></Pressable>}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  card: { backgroundColor: '#fff', borderRadius: 18, padding: 20 },
  p: { marginVertical: 10, lineHeight: 20 },
  mt: { marginTop: 12 },
  off: { opacity: 0.5 },
  small: { fontSize: 12, marginTop: 14 },
  code: { fontSize: 26, letterSpacing: 8, textAlign: 'center', fontWeight: '800' },
  link: { color: C.blue, fontWeight: '700', textAlign: 'center' },
});
