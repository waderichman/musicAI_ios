import { Audio } from "expo-av";
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { StatusBar } from "expo-status-bar";
import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

const defaultApiBase = process.env.EXPO_PUBLIC_API_BASE || "";

export default function App() {
  const [apiBase, setApiBase] = useState(defaultApiBase);
  const [photo, setPhoto] = useState(null);
  const [song, setSong] = useState(null);
  const [sungAudioUrl, setSungAudioUrl] = useState(null);
  const [sound, setSound] = useState(null);
  const [status, setStatus] = useState("Pick a photo to begin.");
  const [busy, setBusy] = useState(false);
  const [sunoBusy, setSunoBusy] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);

  const cleanApiBase = useMemo(() => apiBase.trim().replace(/\/$/, ""), [apiBase]);

  async function pickPhoto() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Photo access needed", "Allow photo access so PhotoSong can create a song from your image.");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: false,
      quality: 0.7,
      base64: true,
    });

    if (result.canceled) return;
    const asset = result.assets[0];
    const jpeg = await ImageManipulator.manipulateAsync(
      asset.uri,
      [{ resize: { width: 1200 } }],
      { compress: 0.82, format: ImageManipulator.SaveFormat.JPEG, base64: true },
    );
    const image = `data:image/jpeg;base64,${jpeg.base64}`;

    setPhoto(jpeg.uri);
    setSong(null);
    setSungAudioUrl(null);
    await createSong(image);
  }

  async function createSong(image) {
    if (!cleanApiBase) {
      Alert.alert("Backend URL needed", "Enter your computer/ngrok backend URL first, then try again.");
      return;
    }

    setBusy(true);
    setStatus("OpenAI is reading the photo and writing the song.");
    try {
      const response = await fetch(`${cleanApiBase}/api/song`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image, stats: {} }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || data.error || "Could not create song.");
      if (!data.song) throw new Error(data.error || "OpenAI did not return a song.");
      setSong(data.song);
      setStatus("Song written. Generate the sung version when you are ready.");
    } catch (error) {
      setStatus(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function generateSungVersion() {
    if (!song || !cleanApiBase) return;

    await stopAudio();
    setSunoBusy(true);
    setStatus("Sending lyrics to Apiframe/Suno.");

    try {
      const response = await fetch(`${cleanApiBase}/api/suno`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: song.title,
          lyrics: song.lyrics,
          mood: song.mood,
          vibe: song.vibe,
          tempo: song.tempo,
          key: song.key,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.enabled) throw new Error(data.detail || data.error || "Could not start Suno.");

      const jobId = data.jobId || data.id || data.taskId || data.task_id || data.job_id;
      if (!jobId) throw new Error("Apiframe did not return a job id.");

      const url = await pollSuno(jobId);
      setSungAudioUrl(url);
      setStatus("Sung version is ready. Press play.");
    } catch (error) {
      setStatus(error.message);
    } finally {
      setSunoBusy(false);
    }
  }

  async function pollSuno(jobId) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < 5 * 60 * 1000) {
      await wait(6000);
      const response = await fetch(`${cleanApiBase}/api/suno/${jobId}`);
      const data = await response.json();
      if (!response.ok || !data.enabled) throw new Error(data.detail || data.error || "Could not check Suno.");

      const statusValue = normalizeStatus(data.status);
      const progress = Number(data.progress || data.percent || data.percentage || 0);
      setStatus(`${titleCase(statusValue.toLowerCase())}${progress ? ` ${progress}%` : ""}. This can take a minute.`);

      const audioUrl = data.audioUrl || data.audioUrls?.[0] || findAudioUrl(data);
      if (statusValue === "COMPLETED" && audioUrl) return audioUrl;
      if (statusValue === "FAILED") throw new Error(data.error || "Suno generation failed.");
    }
    throw new Error("Still generating. Try again in a moment.");
  }

  async function playAudio() {
    if (!sungAudioUrl) return;
    if (sound && isPlaying) {
      await stopAudio();
      return;
    }

    const nextSound = new Audio.Sound();
    await nextSound.loadAsync({ uri: sungAudioUrl });
    nextSound.setOnPlaybackStatusUpdate((playbackStatus) => {
      if (playbackStatus.didJustFinish) {
        setIsPlaying(false);
      }
    });
    await nextSound.playAsync();
    setSound(nextSound);
    setIsPlaying(true);
  }

  async function stopAudio() {
    if (sound) {
      await sound.unloadAsync();
      setSound(null);
    }
    setIsPlaying(false);
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="dark" />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.keyboard}>
        <ScrollView contentContainerStyle={styles.screen} showsVerticalScrollIndicator={false}>
          <View style={styles.header}>
            <View>
              <Text style={styles.brand}>PhotoSong</Text>
              <Text style={styles.title}>Turn a photo into a song.</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Start over"
              style={styles.resetButton}
              onPress={() => {
                stopAudio();
                setPhoto(null);
                setSong(null);
                setSungAudioUrl(null);
                setStatus("Pick a photo to begin.");
              }}
            >
              <Text style={styles.resetText}>↻</Text>
            </Pressable>
          </View>

          <View style={styles.configCard}>
            <Text style={styles.configLabel}>Backend URL</Text>
            <TextInput
              value={apiBase}
              onChangeText={setApiBase}
              placeholder="https://your-ngrok-url.ngrok-free.app"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={styles.input}
            />
          </View>

          <Pressable style={styles.photoButton} onPress={pickPhoto} disabled={busy}>
            {photo ? (
              <Image source={{ uri: photo }} style={styles.photo} />
            ) : (
              <View style={styles.emptyPhoto}>
                <Text style={styles.cameraIcon}>◎</Text>
                <Text style={styles.photoTitle}>Upload a photo</Text>
                <Text style={styles.photoHint}>OpenAI writes the song, Suno sings it.</Text>
              </View>
            )}
          </Pressable>

          <View style={styles.statusCard}>
            {busy || sunoBusy ? <ActivityIndicator color="#3578ff" /> : <View style={styles.statusDot} />}
            <Text style={styles.statusText}>{status}</Text>
          </View>

          {song ? (
            <View style={styles.songStack}>
              <View style={styles.heroCard}>
                <Text style={styles.mood}>{song.mood || "AI Song"}</Text>
                <Text style={styles.songTitle}>{song.title || "PhotoSong"}</Text>
                <Text style={styles.songMeta}>
                  {song.key || "C Major"} · {song.tempo || 110} BPM
                </Text>
              </View>

              <View style={styles.playerCard}>
                <Pressable
                  style={[styles.primaryButton, !sungAudioUrl && styles.disabledButton]}
                  onPress={playAudio}
                  disabled={!sungAudioUrl}
                >
                  <Text style={styles.primaryButtonText}>{isPlaying ? "Stop" : "Play"}</Text>
                </Pressable>
                <Pressable style={styles.secondaryButton} onPress={generateSungVersion} disabled={sunoBusy}>
                  <Text style={styles.secondaryButtonText}>{sunoBusy ? "Generating" : "Generate singing"}</Text>
                </Pressable>
              </View>

              <View style={styles.lyricsCard}>
                <Text style={styles.sectionLabel}>Lyrics</Text>
                <Text style={styles.lyrics}>{song.lyrics}</Text>
              </View>
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function normalizeStatus(status) {
  const value = String(status || "PROCESSING").toUpperCase();
  if (["SUCCESS", "SUCCEEDED", "COMPLETE", "COMPLETED", "DONE", "FINISHED"].includes(value)) return "COMPLETED";
  if (["FAIL", "FAILED", "ERROR", "CANCELED", "CANCELLED"].includes(value)) return "FAILED";
  return value;
}

function findAudioUrl(value) {
  if (!value) return null;
  if (typeof value === "string") return /^https?:\/\//i.test(value) ? value : null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const url = findAudioUrl(item);
      if (url) return url;
    }
  }
  if (typeof value === "object") {
    for (const child of Object.values(value)) {
      const url = findAudioUrl(child);
      if (url) return url;
    }
  }
  return null;
}

function titleCase(value) {
  return value.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#f7f8fb",
  },
  keyboard: {
    flex: 1,
  },
  screen: {
    gap: 16,
    padding: 18,
    paddingBottom: 34,
  },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 16,
  },
  brand: {
    color: "#3578ff",
    fontSize: 12,
    fontWeight: "800",
    textTransform: "uppercase",
  },
  title: {
    maxWidth: 310,
    color: "#14151a",
    fontSize: 42,
    fontWeight: "800",
    lineHeight: 42,
    marginTop: 8,
  },
  resetButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 22,
    backgroundColor: "#ffffff",
    shadowColor: "#18202a",
    shadowOpacity: 0.08,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
  },
  resetText: {
    color: "#14151a",
    fontSize: 22,
    fontWeight: "700",
  },
  configCard: {
    gap: 8,
    padding: 14,
    borderRadius: 18,
    backgroundColor: "#ffffff",
  },
  configLabel: {
    color: "#6f7280",
    fontSize: 12,
    fontWeight: "800",
    textTransform: "uppercase",
  },
  input: {
    minHeight: 42,
    color: "#14151a",
    fontSize: 14,
    borderRadius: 12,
    backgroundColor: "#f1f4f8",
    paddingHorizontal: 12,
  },
  photoButton: {
    minHeight: 300,
    overflow: "hidden",
    borderRadius: 28,
    backgroundColor: "#ffffff",
  },
  photo: {
    width: "100%",
    height: 360,
  },
  emptyPhoto: {
    minHeight: 360,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    padding: 26,
  },
  cameraIcon: {
    width: 82,
    height: 82,
    overflow: "hidden",
    color: "#ffffff",
    fontSize: 50,
    lineHeight: 76,
    textAlign: "center",
    borderRadius: 26,
    backgroundColor: "#3578ff",
  },
  photoTitle: {
    color: "#14151a",
    fontSize: 20,
    fontWeight: "800",
  },
  photoHint: {
    maxWidth: 240,
    color: "#6f7280",
    fontSize: 14,
    lineHeight: 21,
    textAlign: "center",
  },
  statusCard: {
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: 18,
    backgroundColor: "#ffffff",
  },
  statusDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: "#35c486",
  },
  statusText: {
    flex: 1,
    color: "#4a4d57",
    fontSize: 14,
    lineHeight: 20,
  },
  songStack: {
    gap: 14,
  },
  heroCard: {
    minHeight: 190,
    justifyContent: "flex-end",
    gap: 8,
    padding: 22,
    borderRadius: 28,
    backgroundColor: "#14151a",
  },
  mood: {
    color: "#9ec1ff",
    fontSize: 12,
    fontWeight: "800",
    textTransform: "uppercase",
  },
  songTitle: {
    color: "#ffffff",
    fontSize: 32,
    fontWeight: "800",
    lineHeight: 34,
  },
  songMeta: {
    color: "rgba(255,255,255,0.78)",
    fontSize: 14,
  },
  playerCard: {
    flexDirection: "row",
    gap: 10,
  },
  primaryButton: {
    flex: 1,
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 18,
    backgroundColor: "#3578ff",
  },
  disabledButton: {
    opacity: 0.45,
  },
  primaryButtonText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "800",
  },
  secondaryButton: {
    flex: 1,
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 18,
    backgroundColor: "#14151a",
  },
  secondaryButtonText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "800",
  },
  lyricsCard: {
    gap: 12,
    padding: 18,
    borderRadius: 22,
    backgroundColor: "#ffffff",
  },
  sectionLabel: {
    color: "#6f7280",
    fontSize: 12,
    fontWeight: "800",
    textTransform: "uppercase",
  },
  lyrics: {
    color: "#2c2f37",
    fontSize: 15,
    lineHeight: 24,
  },
});
