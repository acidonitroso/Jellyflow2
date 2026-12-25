# JellyFlow

Client moderno per server **Jellyfin** (Windows, Android TV, LG webOS TV e Web) progettato per sfogliare e riprodurre **foto e video uno dopo l'altro** in un unico flusso continuo, con rilevamento automatico dei codec (AC3, DTS, TrueHD, HEVC 10-bit, MKV) e streaming adattivo **HLS**.

Caricando questo progetto su **GitHub** (ramo `main` o `master`), nella scheda **Actions** troverai 3 workflow separati e indipendenti:

---

## 1. Windows (`.exe`) — *Build Windows EXE (Electron)*
- Scarica l'artefatto **`JellyFlow-Windows-EXE`**:
  - `JellyFlow-Portable-1.0.0-x64.exe` (pronto al doppio clic)
  - `JellyFlow-Setup-1.0.0-x64.exe` (installazione con icona)
- Si collega direttamente al tuo Jellyfin locale in HTTP (`http://192.168.x.x:8096`) senza blocchi CORS.

---

## 2. Android TV / Google TV (`.apk`) — *Build Android TV APK (Capacitor)*
- Scarica l'artefatto **`JellyFlow-AndroidTV-APK`** contenente **`JellyFlow-AndroidTV-1.0.0.apk`**.
- **Installazione sulla TV**:
  1. Trasferisci l'`.apk` sulla TV con una chiavetta USB oppure con l'app gratuita **Send Files to TV** (o da PC tramite `adb install JellyFlow-AndroidTV-1.0.0.apk`).
  2. Aprilo da un file manager sulla TV e consenti l'installazione da origini sconosciute.
  3. L'icona **JellyFlow** comparirà direttamente nella schermata Home di Android TV / Google TV.
- **Funzioni TV incluse**: navigazione completa con telecomando (D-Pad, OK, Indietro, Play/Pausa), connessione diretta HTTP in LAN verso Jellyfin, autoplay continuo foto/video e schermo sempre attivo durante la riproduzione.

---

## 3. LG Smart TV (`.ipk`) — *Build LG webOS TV IPK*
- Scarica l'artefatto **`JellyFlow-LG-webOS-IPK`** contenente **`com.jellyflow.tv_1.0.0_all.ipk`**.
- **Installazione sulla TV LG**:
  1. Sulla TV LG apri lo store **Apps** e installa l'app ufficiale gratuita **Developer Mode**.
  2. Accedi con un account sviluppatore LG gratuito, attiva **Dev Mode Status** e **Key Server**.
  3. Sul PC Windows installa **webOS Dev Manager**, collega l'IP della TV e trascina/installa il file `.ipk`.
- **Funzioni LG incluse**: supporto telecomando LG (frecce, OK, tasto Indietro `Back`, Play/Pausa/Avanti/Indietro) + puntatore **Magic Remote** e connessione diretta HTTP in LAN al tuo Jellyfin.

---

## Controlli telecomando TV nel visualizzatore
- **Freccia Sinistra / Destra**: foto o video precedente / successivo
- **Freccia Giù**: mostra la barra dei controlli e delle miniature in basso
- **Freccia Su**: nasconde la barra in basso o accede ai pulsanti in alto
- **OK / Invio**: Play / Pausa
- **Indietro (Back)**: chiude il menu aperto oppure torna alla libreria
