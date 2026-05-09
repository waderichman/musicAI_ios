# PhotoSong Expo App

This is now an Expo React Native app for iPhone testing with Expo Go.

## 1. Start the AI Backend

Keep your API keys on the backend:

```powershell
$env:OPENAI_API_KEY="your_openai_key"
$env:APIFRAME_API_KEY="your_apiframe_key"
npm run server
```

Your backend runs at `http://127.0.0.1:8787` on your computer.

## 2. Make the Backend Reachable From Your Phone

Expo Go on your phone cannot use `127.0.0.1` from your computer. Use your computer LAN IP or an HTTPS tunnel.

LAN example:

```text
http://192.168.1.25:8787
```

ngrok example:

```text
https://your-url.ngrok-free.app
```

Paste that URL into the app's **Backend URL** field.

## 3. Run Expo

```powershell
npm install
npm start
```

Scan the QR code with Expo Go on your iPhone.

## How It Works

Photo upload goes to OpenAI for the song idea and lyrics. The **Generate singing** button sends the lyrics/style to Apiframe/Suno and plays the returned vocal track.
