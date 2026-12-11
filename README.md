# TypeFlow — Folder-to-VS Code Auto Typing System

TypeFlow ek free Windows desktop application hai jo aapke ready-made project folder ko ek naye folder mein **Visual Studio Code** ke andar **character-by-character keyboard typing** ke through recreate karta hai.

---

## GitHub se Download Kaise Karein? (Users ke liye)

> **Important:** Aapko **Code -> Download ZIP** download **NAHI** karna hai. Sirf **Releases** page se `.exe` file download karein:

1. **Releases Page Open Karein:**
   👉 **[Download Latest TypeFlow (.exe)](https://github.com/ApnaShashank/typeflow/releases/latest)**
2. **Assets** section mein se in dono mein se koi **ek** file download karein:
   - **`TypeFlow 1.0.0.exe`** *(Recommended — Portable)*: Isse install karne ki zaroorat nahi hai. Download karke seedha **double-click** karein aur app chal jayega.
   - **`TypeFlow Setup 1.0.0.exe`** *(Installer)*: Agar aap app ko Windows mein install karna chahte hain to ye download karein.
3. **Windows Defender Warning (Agar Pehli Baar Aaye):**
   - Agar Windows *"Windows protected your PC"* dikhaye, to **More info** par click karke **Run anyway** dabayein.

### Zaroori Requirement
- Windows 10 / 11 (64-bit)
- Aapke laptop par **Visual Studio Code** installed hona chahiye.

---

## TypeFlow Kaise Use Karein? (Step-by-Step)

1. **`TypeFlow 1.0.0.exe` Open Karein.**
2. **Theme Choose Karein (Optional):** Top-right mein Sun/Moon icon se **Dark Mode** ya **Light Mode** switch kar sakte hain.
3. **Source Folder Select Karein:** **Source Folder -> Browse** par click karke apna original project folder chunein. TypeFlow automatically files scan kar lega (`node_modules`, `.git`, `dist`, `build`, `coverage` by default skip hote hain).
4. **Destination Folder Select Karein:** **Destination Folder -> Browse** par click karke ek **khali (empty) folder** chunein jahan naya project type hoga.
5. **Typing Speed Set Karein (Optional):** Niche **Typing Engine Settings** tab mein **Normal (360 CPM)**, **Fast (900 CPM)**, **Ultra (1800 CPM)**, ya **Turbo (3600 CPM)** select kar sakte hain (typing chalte waqt bhi live change kar sakte hain).
6. **Start Typing (`F6`):**
   - Confirmation checkbox par tick lagayein.
   - **Start Typing (F6)** button par click karein.
   - TypeFlow khud VS Code open karega, **Connected** status verify karega, aur har file ko character-by-character type karega.

### Keyboard Shortcuts
- **`F6`** — Start Typing
- **`F7`** — Pause / Resume
- **`F8`** — Emergency Stop (turant sab kuch rokne ke liye)

---

## Common Problems & Solutions

- **"VS Code is not connected" / Disconnected:**
  - **Open Destination in Editor** par click karein aur 3–5 second wait karein. Agar purana VS Code khula hai to use band karke dubara try karein.
- **"PAUSED FOCUS LOSS":**
  - Typing ke dauran agar aap kisi aur app par click kar dete hain, to TypeFlow safety ke liye pause ho jata hai taaki galat window mein type na ho. Dubara chalane ke liye **Resume (`F7`)** dabayein.
- **"File already exists in Destination Folder":**
  - Hamesha ek khali Destination Folder chunein, ya warning banner mein **Allow Overwrite** par click karein.

---

## Support & Community

- **Support Number:** `8808108802`
- **WhatsApp Channel:** https://whatsapp.com/channel/0029Vb5sL50AzNbzJycvRg2p

---

## Developers ke liye (Source Code se Chalane ke liye)

*(Normal users ko iski zaroorat nahi hai; upar Releases se `.exe` download karein.)*

```powershell
git clone https://github.com/ApnaShashank/typeflow.git
cd typeflow
npm install
npm run electron:dev
```

Standalone `.exe` build karne ke liye:
```powershell
npm run build
npx electron-builder --win
```
(Output `release/` folder mein banega.)
