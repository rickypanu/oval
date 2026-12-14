import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { api } from '../lib/api';
import { useAuth } from '../lib/store';
import { usernameHint } from '../lib/validate';

/** Email for password resets: add it, get a 6-digit code (sent with Brevo), type it in. */
function EmailCard() {
  const { user, setUser } = useAuth();
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  if (!user) return null;
  const verified = !!user.email && !!user.email_verified;
  const showForm = editing || !user.email;
  const waiting = pending ?? (!verified && user.email ? user.email : null);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    try { await fn(); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Something went wrong' }); } finally { setBusy(false); }
  };
  const start = () => act(async () => {
    const r = await api.startEmail(email.trim());
    setPending(r.email);
    setEditing(false);
    setMsg({ ok: true, text: `Code sent to ${r.email}. Check spam too.` });
  });
  const resend = () => act(async () => {
    const r = await api.resendEmailCode();
    setMsg({ ok: true, text: `New code sent to ${r.email}.` });
  });
  const verify = () => act(async () => {
    const r = await api.verifyEmail(code);
    setUser({ ...user, email: r.email, email_verified: true });
    setPending(null);
    setCode('');
    setMsg({ ok: true, text: 'Email verified. You can now reset your password with it.' });
  });

  return (
    <>
      <Text style={styles.h2}>Email</Text>
      <View style={styles.card}>
        {user.email && !editing && (
          <Text style={{ color: '#2d3748' }}>
            {user.email}  {verified ? <Text style={{ color: '#16a34a', fontWeight: '700' }}>✓ verified</Text> : <Text style={{ color: '#d97706', fontWeight: '700' }}>not verified</Text>}
          </Text>
        )}
        {!verified && waiting && !showForm && (
          <>
            <Text style={[styles.muted, { marginTop: 8 }]}>Type the 6-digit code we emailed you.</Text>
            <TextInput value={code} onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad"
              maxLength={6} placeholder="123456" style={[styles.input, { letterSpacing: 6, fontSize: 20, textAlign: 'center' }]} />
            <Pressable style={[styles.btn, (code.length !== 6 || busy) && styles.off]} disabled={code.length !== 6 || busy} onPress={verify}>
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Verify</Text>}
            </Pressable>
            <Pressable onPress={resend} disabled={busy} style={{ marginTop: 10 }}><Text style={{ color: '#2b6cb0', fontWeight: '600' }}>Send a new code</Text></Pressable>
          </>
        )}
        {showForm ? (
          <>
            <Text style={styles.muted}>Add an email so you can reset your password yourself. Nobody else sees it.</Text>
            <TextInput value={email} onChangeText={setEmail} placeholder="you@example.com" autoCapitalize="none" autoCorrect={false}
              keyboardType="email-address" style={styles.input} />
            <Pressable style={[styles.btn, (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()) || busy) && styles.off]}
              disabled={!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()) || busy} onPress={start}>
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Send code</Text>}
            </Pressable>
            {editing && <Pressable onPress={() => setEditing(false)} style={{ marginTop: 10 }}><Text style={styles.muted}>Cancel</Text></Pressable>}
          </>
        ) : (
          <Pressable onPress={() => { setEditing(true); setEmail(''); }} style={{ marginTop: 10 }}>
            <Text style={{ color: '#2b6cb0', fontWeight: '600' }}>Change email</Text>
          </Pressable>
        )}
        {msg && <Text style={msg.ok ? styles.good : styles.bad}>{msg.text}</Text>}
      </View>
    </>
  );
}

export default function AccountScreen() {
  const { user, setUser } = useAuth();
  const [name, setName] = useState(user?.name ?? '');
  const [username, setUsername] = useState(user?.username ?? '');
  const [profileMsg, setProfileMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [passMsg, setPassMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [savingPass, setSavingPass] = useState(false);

  useEffect(() => {
    if (user) {
      setName(user.name);
      setUsername(user.username ?? '');
    }
  }, [user?.id]);

  if (!user) return null;
  const hasPassword = user.has_password;
  const uProblem = usernameHint(username);
  const profileChanged = name.trim() !== user.name || username !== (user.username ?? '');

  const saveProfile = async () => {
    setSavingProfile(true);
    setProfileMsg(null);
    try {
      const body: { name?: string; username?: string } = {};
      if (name.trim() !== user.name) body.name = name.trim();
      if (username !== (user.username ?? '')) body.username = username;
      setUser(await api.updateProfile(body));
      setProfileMsg({ ok: true, text: 'Saved.' });
    } catch (e) {
      setProfileMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not save' });
    } finally {
      setSavingProfile(false);
    }
  };

  const passProblem =
    next && next.length < 8 ? 'At least 8 characters.' : confirm && next !== confirm ? "Passwords don't match." : null;
  const passReady = next.length >= 8 && next === confirm && (!hasPassword || current.length > 0);

  const savePassword = async () => {
    setSavingPass(true);
    setPassMsg(null);
    try {
      await api.changePassword(next, hasPassword ? current : undefined);
      setCurrent('');
      setNext('');
      setConfirm('');
      setUser({ ...user, has_password: true });
      setPassMsg({
        ok: true,
        text: hasPassword ? 'Password changed.' : `Password added. You can now also log in as @${user.username}.`,
      });
    } catch (e) {
      setPassMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not change password' });
    } finally {
      setSavingPass(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
        <Text style={styles.h2}>Profile</Text>
        <View style={styles.card}>
          <Text style={styles.label}>Name</Text>
          <TextInput value={name} onChangeText={setName} maxLength={30} style={styles.input} autoCapitalize="words" />
          <Text style={styles.label}>Username</Text>
          <TextInput
            value={username}
            onChangeText={(t) => setUsername(t.toLowerCase().replace(/\s/g, '').replace(/^@/, ''))}
            maxLength={30}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />
          {uProblem && <Text style={styles.bad}>{uProblem}</Text>}
          <Pressable
            style={[styles.btn, (!profileChanged || !!uProblem || !name.trim()) && styles.off]}
            disabled={!profileChanged || !!uProblem || !name.trim() || savingProfile}
            onPress={saveProfile}
          >
            {savingProfile ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Save</Text>}
          </Pressable>
          {profileMsg && <Text style={profileMsg.ok ? styles.good : styles.bad}>{profileMsg.text}</Text>}
        </View>

        <Text style={styles.h2}>{hasPassword ? 'Change password' : 'Add a password'}</Text>
        <View style={styles.card}>
          {!hasPassword && (
            <Text style={styles.muted}>
              You signed in with Google. Add a password to also log in with @{user.username} and a password.
            </Text>
          )}
          {hasPassword && (
            <>
              <Text style={styles.label}>Current password</Text>
              <TextInput value={current} onChangeText={setCurrent} secureTextEntry autoCapitalize="none" style={styles.input} />
            </>
          )}
          <Text style={styles.label}>New password</Text>
          <TextInput value={next} onChangeText={setNext} secureTextEntry autoCapitalize="none" style={styles.input} />
          <Text style={styles.label}>Confirm new password</Text>
          <TextInput value={confirm} onChangeText={setConfirm} secureTextEntry autoCapitalize="none" style={styles.input} />
          {passProblem && <Text style={styles.bad}>{passProblem}</Text>}
          <Pressable style={[styles.btn, !passReady && styles.off]} disabled={!passReady || savingPass} onPress={savePassword}>
            {savingPass ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>{hasPassword ? 'Change password' : 'Add password'}</Text>}
          </Pressable>
          {passMsg && <Text style={passMsg.ok ? styles.good : styles.bad}>{passMsg.text}</Text>}
        </View>

        <EmailCard />

        <Text style={styles.footer}>{user.google ? 'Linked to Google.' : ''}</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 16, paddingBottom: 48 },
  h2: { fontSize: 18, fontWeight: '700', color: '#1d3557', marginTop: 16, marginBottom: 8 },
  card: { backgroundColor: '#fff', borderRadius: 14, padding: 14, borderWidth: 1, borderColor: '#e2e8f0' },
  label: { color: '#4a5568', fontWeight: '600', marginTop: 10 },
  input: { backgroundColor: '#f8fafc', borderRadius: 10, padding: 12, fontSize: 16, borderWidth: 1, borderColor: '#d9e0ea', marginTop: 4 },
  btn: { marginTop: 16, backgroundColor: '#FF5B2E', borderRadius: 10, padding: 13, alignItems: 'center' },
  off: { opacity: 0.45 },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  good: { color: '#16a34a', marginTop: 8 },
  bad: { color: '#dc2626', marginTop: 6 },
  muted: { color: '#718096' },
  footer: { color: '#94a3b8', marginTop: 16, textAlign: 'center' },
});
