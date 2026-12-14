import { router } from 'expo-router';
import Icon from '../components/ui/Icon';
import { type ComponentRef, type Ref, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { api } from '../lib/api';
import { lastCrash, STAGE_TEXT } from '../lib/crashTrail';
import { getGoogleIdToken, googleConfigured } from '../lib/googleAuth';
import { useAuth } from '../lib/store';
import type { User } from '../lib/types';
import { usernameHint } from '../lib/validate';

const NAVY = '#13233F';
const ORANGE = '#FF5B2E';

type Mode = 'login' | 'signup';

export default function Login() {
  const [mode, setMode] = useState<Mode>('login');
  const [busy, setBusy] = useState<null | 'form' | 'google'>(null);
  const [error, setError] = useState<string | null>(null);
  const setSession = useAuth((s) => s.setSession);

  const done = async (res: { token: string; user: User }) => setSession(res.token, res.user);
  const run = async (kind: 'form' | 'google', fn: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setBusy(null);
    }
  };

  const google = () =>
    run('google', async () => {
      const idToken = await getGoogleIdToken();
      if (!idToken) return; // cancelled
      await done(await api.googleLogin(idToken));
    });

  const switchMode = (m: Mode) => {
    setMode(m);
    setError(null);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Image source={require('../../assets/logo-wordmark-light.png')} style={styles.logo} resizeMode="contain" accessibilityLabel="Ovalo" />
          <Text style={styles.tagline}>
            {mode === 'login' ? 'Your ground. Live.' : 'Sign up to run with everyone on the PU ground, live.'}
          </Text>
          {lastCrash() && (
            <Text style={styles.crashNote}>Ovalo closed {STAGE_TEXT[lastCrash()!]} last time. The details were sent automatically, so we can fix it.</Text>
          )}

          {mode === 'signup' && googleConfigured && (
            <>
              <GoogleButton onPress={google} busy={busy === 'google'} disabled={!!busy} />
              <Or />
            </>
          )}

          {mode === 'login' ? (
            <LoginForm busy={busy === 'form'} disabled={!!busy} onSubmit={(l, p) => run('form', async () => done(await api.login(l, p)))} />
          ) : (
            <SignupForm busy={busy === 'form'} disabled={!!busy} onSubmit={(b) => run('form', async () => done(await api.signup(b)))} />
          )}

          {error && <Text style={styles.error}>{error}</Text>}

          {mode === 'login' && googleConfigured && (
            <>
              <Or />
              <GoogleButton onPress={google} busy={busy === 'google'} disabled={!!busy} />
            </>
          )}

          {mode === 'login' && (
            <Pressable onPress={() => router.push('/forgot')} hitSlop={8}>
              <Text style={styles.forgot}>Forgot your password?</Text>
            </Pressable>
          )}
        </View>

        <View style={[styles.card, styles.switchCard]}>
          {mode === 'login' ? (
            <Text style={styles.switchText}>
              Don't have an account?{' '}
              <Text style={styles.link} onPress={() => switchMode('signup')}>Sign up</Text>
            </Text>
          ) : (
            <Text style={styles.switchText}>
              Have an account?{' '}
              <Text style={styles.link} onPress={() => switchMode('login')}>Log in</Text>
            </Text>
          )}
        </View>

      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function LoginForm({ onSubmit, busy, disabled }: { onSubmit: (login: string, password: string) => void; busy: boolean; disabled: boolean }) {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const passRef = useRef<ComponentRef<typeof TextInput>>(null);
  const ready = login.trim().length > 0 && password.length > 0;
  const submit = () => ready && !disabled && onSubmit(login.trim(), password);
  return (
    <>
      <TextInput
        value={login}
        onChangeText={setLogin}
        placeholder="Username or email"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username"
        textContentType="username"
        returnKeyType="next"
        onSubmitEditing={() => passRef.current?.focus()}
        style={styles.input}
        placeholderTextColor="#94a3b8"
      />
      <PasswordInput ref={passRef} value={password} onChange={setPassword} onSubmit={submit} autoComplete="current-password" />
      <Pressable style={[styles.btn, !ready && styles.btnOff]} onPress={submit} disabled={!ready || disabled}>
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Log in</Text>}
      </Pressable>
    </>
  );
}

function SignupForm({
  onSubmit,
  busy,
  disabled,
}: {
  onSubmit: (b: { username: string; name: string; password: string; email?: string }) => void;
  busy: boolean;
  disabled: boolean;
}) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [avail, setAvail] = useState<{ for: string; ok: boolean; reason: string | null } | null>(null);

  const localProblem = usernameHint(username);
  // Live "is this username free?" check, 400 ms after typing stops.
  useEffect(() => {
    if (!username || localProblem) return;
    const u = username;
    const t = setTimeout(() => {
      api.usernameAvailable(u)
        .then((r) => setAvail({ for: u, ok: r.available, reason: r.reason }))
        .catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [username, localProblem]);

  const known = avail && avail.for === username ? avail : null;
  const emailOk = !email.trim() || /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email.trim());
  const passProblem = password && password.length < 8 ? 'At least 8 characters.' : null;
  const ready = !!name.trim() && !!username && !localProblem && known?.ok !== false && password.length >= 8 && emailOk;
  const submit = () =>
    ready && !disabled && onSubmit({ username, name: name.trim(), password, ...(email.trim() ? { email: email.trim() } : {}) });

  return (
    <>
      <TextInput
        value={email}
        onChangeText={setEmail}
        placeholder="Email (optional)"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        autoComplete="email"
        style={styles.input}
        placeholderTextColor="#94a3b8"
      />
      {!emailOk && <Text style={styles.hintBad}>Enter a valid email, or leave it empty.</Text>}
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder="Full name"
        autoCapitalize="words"
        autoComplete="name"
        maxLength={30}
        style={styles.input}
        placeholderTextColor="#94a3b8"
      />
      <View>
        <TextInput
          value={username}
          onChangeText={(t) => setUsername(t.toLowerCase().replace(/\s/g, '').replace(/^@/, ''))}
          placeholder="Username"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username-new"
          maxLength={30}
          style={[styles.input, { paddingRight: 44 }]}
          placeholderTextColor="#94a3b8"
        />
        {!!username && !localProblem && known && (
          <View style={styles.badge}><Icon name={known.ok ? 'checkmark-circle' : 'close-circle'} size={20} color={known.ok ? '#16a34a' : '#dc2626'} /></View>
        )}
      </View>
      {localProblem ? (
        <Text style={styles.hintBad}>{localProblem}</Text>
      ) : known && !known.ok ? (
        <Text style={styles.hintBad}>{known.reason}</Text>
      ) : known?.ok ? (
        <Text style={styles.hintGood}>@{username} is available</Text>
      ) : null}
      <PasswordInput value={password} onChange={setPassword} onSubmit={submit} autoComplete="new-password" />
      {passProblem && <Text style={styles.hintBad}>{passProblem}</Text>}
      <Pressable style={[styles.btn, !ready && styles.btnOff]} onPress={submit} disabled={!ready || disabled}>
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Sign up</Text>}
      </Pressable>
    </>
  );
}

type PasswordProps = {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  autoComplete: 'current-password' | 'new-password';
  ref?: Ref<ComponentRef<typeof TextInput>>;
};

function PasswordInput({ value, onChange, onSubmit, autoComplete, ref }: PasswordProps) {
  const [show, setShow] = useState(false);
  return (
    <View>
      <TextInput
        ref={ref}
        value={value}
        onChangeText={onChange}
        placeholder="Password"
        secureTextEntry={!show}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete={autoComplete}
        textContentType={autoComplete === 'new-password' ? 'newPassword' : 'password'}
        returnKeyType="go"
        onSubmitEditing={onSubmit}
        maxLength={128}
        style={[styles.input, { paddingRight: 64 }]}
        placeholderTextColor="#94a3b8"
      />
      {!!value && (
        <Pressable onPress={() => setShow((s) => !s)} style={styles.show} hitSlop={8}>
          <Text style={styles.showText}>{show ? 'Hide' : 'Show'}</Text>
        </Pressable>
      )}
    </View>
  );
}

function GoogleButton({ onPress, busy, disabled }: { onPress: () => void; busy: boolean; disabled: boolean }) {
  return (
    <Pressable style={styles.google} onPress={onPress} disabled={disabled}>
      {busy ? (
        <ActivityIndicator color={NAVY} />
      ) : (
        <>
          <Text style={styles.googleG}>G</Text>
          <Text style={styles.googleText}>Continue with Google</Text>
        </>
      )}
    </Pressable>
  );
}

function Or() {
  return (
    <View style={styles.orRow}>
      <View style={styles.orLine} />
      <Text style={styles.orText}>OR</Text>
      <View style={styles.orLine} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexGrow: 1, justifyContent: 'center', padding: 20, paddingTop: 56, backgroundColor: '#f6f8fb' },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 22, borderWidth: 1, borderColor: '#e5eaf1' },
  logo: { width: 200, height: 76, alignSelf: 'center' },
  tagline: { fontSize: 15, fontWeight: '600', color: '#4a5568', textAlign: 'center', marginTop: 2, marginBottom: 18 },
  crashNote: { color: '#b7791f', backgroundColor: '#fff8e6', borderRadius: 8, padding: 8, marginBottom: 12, fontSize: 12 },
  input: {
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    borderWidth: 1,
    borderColor: '#d9e0ea',
    marginTop: 8,
    color: '#0f172a',
  },
  badge: { position: 'absolute', right: 14, top: 16 },
  hintBad: { color: '#dc2626', fontSize: 12, marginTop: 4, marginLeft: 4 },
  hintGood: { color: '#16a34a', fontSize: 12, marginTop: 4, marginLeft: 4 },
  show: { position: 'absolute', right: 14, top: 21 },
  showText: { color: NAVY, fontWeight: '700' },
  btn: { marginTop: 16, backgroundColor: ORANGE, borderRadius: 10, padding: 14, alignItems: 'center' },
  btnOff: { opacity: 0.45 },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  error: { color: '#dc2626', marginTop: 12, textAlign: 'center' },
  orRow: { flexDirection: 'row', alignItems: 'center', marginVertical: 18 },
  orLine: { flex: 1, height: 1, backgroundColor: '#e2e8f0' },
  orText: { marginHorizontal: 14, color: '#94a3b8', fontWeight: '700', fontSize: 13 },
  google: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: '#fff',
    borderRadius: 10,
    padding: 13,
    borderWidth: 1,
    borderColor: '#d9e0ea',
  },
  googleG: { fontSize: 19, fontWeight: '800', color: '#4285F4' },
  googleText: { fontSize: 16, fontWeight: '600', color: '#1f2937' },
  forgot: { color: '#2b6cb0', fontSize: 13, fontWeight: '600', textAlign: 'center', marginTop: 16 },
  switchCard: { marginTop: 12, alignItems: 'center', paddingVertical: 18 },
  switchText: { color: '#4a5568', fontSize: 15 },
  link: { color: ORANGE, fontWeight: '700' },
});
