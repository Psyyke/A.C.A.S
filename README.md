<img width="2000" height="500" alt="largehero" src="assets/images/largehero.png" />

# A.C.A.S (Advanced Chess Assistance System)

> [!WARNING]
> A.C.A.S is currently in development. Expect bugs, especially on variants.

A.C.A.S (Advanced Chess Assistance System) is an open-source chess assistant (**not a chess cheat**), designed to help you make better moves using a chess engine. Just install the userscript, open the A.C.A.S GUI, and you're ready to go. No downloads necessary!

![Screenshot of A.C.A.S](assets/images/mock.png)

> [!CAUTION]
> The use of A.C.A.S may violate the rules and lead to disqualification or banning from tournaments and online platforms. A.C.A.S is meant to be used as a real-time learning tool. Remember, struggling at chess doesn't mean you're unintelligent... it's not an IQ test, just a board game. And even IQ tests only measure certain aspects of your abilities. Use A.C.A.S fairly, be kind to other players.

| [▶️ Open A.C.A.S](https://acaschess.com/) | [⬇️ Install (GreasyFork)](https://greasyfork.org/en/scripts/459137-a-c-a-s-advanced-chess-assistance-system)  | [💬 Discuss With Community](https://hakorr.github.io/Userscripts/community/invite)
|-------|-------|-------|

* Many built in WebAssembly engines (faster than JS)
* External engines (via an installable localhost server)
* Supports all chess sites (chess.com, lichess.org, etc.)
* Reads any chess board on your screen (screenshare feature)
* Multiple suggestions, arrows, variants, fonts
* Multi-engine support, each with own settings
* Ability to modify any engine UCI options (e.g. ELO, depth, multiPV, skill)
* Visual board metrics (safe, contested, enemy squares, captured pieces)
* Move feedback and opponent predictions
* Render directly on external boards (or stay hidden via ghost mode)
* Audio TTS suggestions with adjustable speed
* Floating panel for stability and faster calculation
* Customizable themes (colors, fonts, textures)
* Chess variants supported (chess960, Fairy Stockfish variants)
* Translated into 30+ languages
* No anti-features on userscript

<details>
<summary>Used Libraries ❤️</summary>

| Library | Description | License |
|--------|------------|---------|
| [Fairy Stockfish WASM](https://github.com/fairy-stockfish/fairy-stockfish.wasm) | Chess engine (variants) | GPL-3.0 |
| [Stockfish WASM](https://github.com/nmrugg/stockfish.js/) | Chess engine (main engine) | GPL-3.0 |
| [lila-stockfish-web](https://github.com/lichess-org/lila-stockfish) | Additional Stockfish WASM engines | GPL-3.0 |
| [ZeroFish](https://github.com/schlawg/zerofish) | WASM port of Lc0 and Stockfish | GPL-3.0 |
| [Lc0](https://github.com/LeelaChessZero/lc0) | Neural chess engine in the browser | GPL-3.0-or-later |
| [Maia-Chess](https://github.com/CSSLab/maia-chess) | Human-like NN weights | GPL-3.0 |
| [Maia-Platform-Frontend](https://github.com/CSSLab/maia-platform-frontend) | Maia 2 engine source | MIT |
| [Maia 3](https://github.com/CSSLab/maia-chess) | Human-like Elo-aware neural chess engine | GPL-3.0 |
| [Rodent V](https://github.com/nescitus/Rodent-V) | Personality-based NNUE chess engine | GPL-3.0 |
| [Fusion](https://github.com/Psyyke/A.C.A.S/tree/main/app/assets/engines/Fusion) | Combines Stockfish with human-like Maia play | GPL-3.0 |
| [Lozza](https://github.com/op12no2/lozza) | Additional chess engine | MIT |
| [Pena](https://github.com/Psyyke/A.C.A.S/tree/main/app/assets/engines/pena-v2) | Chess coaching and speech interface | GPL-3.0 |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) | Native GGUF AI runtime | MIT |
| [Wllama](https://github.com/ngxson/wllama) | GGUF AI runtime for the browser | MIT |
| [Whisper](https://github.com/openai/whisper) | Optional speech recognition model | MIT |
| [ZONOS3-Mini](https://github.com/Zyphra/ZONOS3-Mini) | WebGPU speech synthesis runtime | MIT |
| [COI-Serviceworker](https://github.com/gzuidhof/coi-serviceworker) | Enables WASM on GitHub Pages | MIT |
| [ChessgroundX](https://github.com/gbtami/chessgroundx) | Chessboard UI (modified) | GPL-3.0 |
| [FileSaver](http://purl.eligrey.com/github/FileSaver.js) | Save config files | MIT |
| [bodymovin (lottie-web)](https://github.com/airbnb/lottie-web) | SVG animations | MIT |
| [chess.js](https://github.com/jhlywa/chess.js) | Game logic (Maia 2) | BSD-2-Clause |
| [onnxruntime-web](https://github.com/Microsoft/onnxruntime) | Run ML models in browser | MIT |
| [Klaro!](https://github.com/klaro-org/klaro-js) | Cookie consent manager | BSD 3-Clause |
| [SnapDOM](https://github.com/zumerlab/snapdom) | DOM to image screenshots | MIT |
| [UniversalBoardDrawer](https://github.com/Hakorr/UniversalBoardDrawer) | Draw arrows on boards | GPL-3.0 |
| [CommLink](https://github.com/AugmentedWeb/CommLink) | Cross-window communication | GPL-3.0 |
| [Bootstrap Icons](https://getbootstrap.com/) | Icon set | MIT |
| [Mona Sans](https://github.com/github/mona-sans) | Font (GitHub) | SIL Open Font License |
| [Rubik](https://fonts.google.com/specimen/Rubik) | Sans-serif font | SIL Open Font License |
| [IBM Plex Sans](https://github.com/IBM/plex) | IBM typeface | SIL Open Font License |
| [ws](https://github.com/websockets/ws) | WebSocket server library | MIT |
| [electron-store](https://github.com/sindresorhus/electron-store) | Persistent desktop settings | MIT |
| [uiohook-napi](https://github.com/SnosMe/uiohook-napi) | Native desktop keyboard and mouse hooks | MIT and LGPL-3.0 |
| [Electron](https://www.electronjs.org/) | Desktop app framework | MIT |

There might be more, thank you for your understanding!

</details>

<table style="width: 100%; table-layout: fixed;">
  <tr>
    <td style="width: 50%; padding: 5px;">
      <img
        src="https://github.com/user-attachments/assets/a1ad752d-ce67-460e-a839-4ec06605f64b"
        alt="example"
        style="width: 100%; max-width: 520px; height: auto;"
      />
    </td>
    <td style="width: 50%; padding: 5px;">
      <img
        src="https://github.com/user-attachments/assets/ed56e059-042a-4630-a8f9-c3c432ca474b"
        alt="example2"
        style="width: 100%; max-width: 520px; height: auto;"
      />
    </td>
  </tr>
</table>

<img width="2381" height="1797" alt="image" src="https://github.com/user-attachments/assets/4172ec0f-0479-44b1-9b0c-76d594a6a60e" />

## How does it work?

<table>
<tr>
<th>A.C.A.S (Tab #1)</th>
<th>Chess Website (Tab #2)</th>
</tr>
<tr>
<td><img alt="image" src="https://github.com/user-attachments/assets/7b6e264f-1918-4e6f-ba0a-69b567faa9f3" style="max-width:100%; max-height:500px; width:auto; height:auto;" /></td>
<td><img alt="image" src="https://github.com/user-attachments/assets/ea35a737-570c-4b12-a15b-187d41e9a0c9" style="max-width:100%; max-height:500px; width:auto; height:auto;" /></td>
</tr>
<tr>
<td>The engine runs in a completely separate tab from the chess game, keeping it fully isolated from the game page. The chess website cannot block or interfere with A.C.A.S.</td>
<td>A.C.A.S sends move data via <a href="https://github.com/AugmentedWeb/CommLink">CommLink</a>, while the userscript displays the data on the chessboard using <a href="https://github.com/Hakorr/UniversalBoardDrawer">UniversalBoardDrawer</a>. <i>This requires the "Display Moves On External Site" setting to be enabled.</i></td>
</tr>
</table>

If you're having issues, please visit the [help](https://acaschess.com/troubleshoot/) page. Developers can visit the [development](https://acaschess.com/development/) page. Thank you!

<img width="1903" height="1676" alt="acas" src="https://github.com/user-attachments/assets/cbb510f0-5083-4a6b-9bd5-a7b91d390e68" />
