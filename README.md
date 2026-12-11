# TypeFlow — Folder-to-VS Code Auto Typing System

TypeFlow ek Windows desktop application hai jo aapke ready-made source project folder ko ek naye destination folder mein **Visual Studio Code** ke andar **character-by-character keyboard typing** ke through recreate karta hai.

---

## Users ke liye Kaise Use Karein (.exe Version)

Aapko sirf **`TypeFlow 1.0.0.exe` (Portable)** ya **`TypeFlow Setup 1.0.0.exe` (Installer)** file chalani hai. Node.js ya source code ki zaroorat nahi hai—bas aapke Windows laptop par **Visual Studio Code** installed hona chahiye.

### Step-by-Step Guide

1. **TypeFlow Open Karein:** `TypeFlow 1.0.0.exe` par double-click karein.
2. **Theme Choose Karein (Optional):** Top-right mein Sun/Moon icon se **Dark Mode** ya **Light Mode** switch kar sakte hain.
3. **Source Folder Select Karein:** **Source Folder -> Browse** par click karke apna original project folder chunein. TypeFlow automatically files scan karke tree dikha dega (`node_modules`, `.git`, `dist`, `build`, `coverage` by default skip hote hain).
4. **Destination Folder Select Karein:** **Destination Folder -> Browse** par click karke ek **khali (empty) folder** chunein jahan naya project type hoga.
   *(Ek baar select karne par TypeFlow aapke folders aur settings yaad rakhta hai.)*
5. **Typing Speed Set Karein (Optional):** Niche **Typing Engine Settings** tab mein aap **Normal (360 CPM)**, **Fast (900 CPM)**, **Ultra (1800 CPM)**, ya **Turbo (3600 CPM)** select kar sakte hain—ye typing chalte waqt bhi live change ho sakta hai.
6. **Start Typing (F6):**
   - Confirmation checkbox tick karein.
   - **Start Typing (F6)** par click karein.
   - TypeFlow khud VS Code open karega, **Connected** status verify karega, har file ko ek-ek karke kholega, aur character-by-character typing shuru kar dega.

### Keyboard Shortcuts

- **`F6`**: Start Typing
- **`F7`**: Pause / Resume
- **`F8`**: Emergency Stop (turant sab kuch rokne ke liye)

---

## Common Problems & Solutions

- **"VS Code is not connected" / Disconnected:**
  - **Open Destination in Editor** click karein aur 3–5 second wait karein. Agar purana VS Code khula ho to use reload/close karke dubara try karein.
- **"PAUSED FOCUS LOSS":**
  - Typing ke dauran agar aap kisi doosre app par click kar dete hain, to TypeFlow safety ke liye turant pause ho jata hai taaki galat window mein type na ho. Dubara chalane ke liye **Resume (F7)** dabayein.
- **"File already exists in Destination Folder":**
  - Hamesha ek khali Destination Folder chunein, ya warning banner mein **Allow Overwrite** par click karein.

---

## Support & Updates

- **Support Number:** `8808108802`
- **WhatsApp Channel:** https://whatsapp.com/channel/0029Vb5sL50AzNbzJycvRg2p

---

## Developers ke liye (Source Code & Build)

```powershell
# Dependencies install karein
npm install

# Development mode mein chalayein
npm run electron:dev

# Typecheck, tests aur production build
npm run typecheck
npm test
npm run build

# Standalone Windows .exe banayein (output: release/ folder)
npm run electron:build
```
