我建议把这个新项目暂时命名为 **Groove Player**，作为 Groove Studio 的姊妹项目，但采用完全独立的 Repository、UI 和开发路线。

下面这份 Plan 可以作为新 Repository 的 `PLAN.md`，也可以作为后续 Coding Agent 的开发依据。

# **Groove Player — Development Plan**

# **Groove Player**

Your music. Your score. Your tempo.

Desktop-first Drum Practice Application

Platform

**Web / PWA**

Architecture

**Local-first**

Repository

**Independent**

## **1. Project Vision**

Groove Player is a desktop-first drum practice application that synchronizes drum notation with music tracks, allowing users to practice complete songs through interactive sheet music, adjustable playback speed, and automatic page turning.

核心目标：

- 跟着真实歌曲练习鼓谱。
- 支持老师提供的简化版鼓谱，而不局限于原曲鼓谱。
- 在电脑、电视或外接显示器上清晰显示乐谱。
- 自动高亮当前小节、节拍和音符。
- 无需账户、服务器或订阅。
- 支持本地存储和离线使用。

### **与 Groove Studio 的关系**

|            | Groove Studio  | Groove Player      |
| ---------- | -------------- | ------------------ |
| 定位         | Create & Learn | Practice & Perform |
| 设备         | 手机、平板          | 电脑、大屏幕             |
| 鼓谱编辑       | 完整编辑器          | 基础修正               |
| 歌曲伴奏       | 不需要            | 核心功能               |
| 自动加速       | 基础技巧训练         | 歌曲练习               |
| 音频同步       | 无              | 支持                 |
| 乐谱分页       | PDF            | 实时交互               |
| Repository | 现有             | 全新                 |

两个项目通过统一的 Song JSON 格式交换数据，而不是共享整个应用架构。

## **2. Application Structure**

新应用只需要四个主要页面。

| Page          | Responsibility |
| ------------- | -------------- |
| Song Library  | 歌曲管理、导入、搜索     |
| Song Setup    | 鼓谱、音频、时间同步     |
| Song Practice | 播放、循环、速度调整     |
| Stage Mode    | 全屏鼓谱、自动翻页      |

Stage Mode 可以先实现为 Player 的全屏模式，后期再开发成独立窗口。

## **3. UI / UX Design**

### **3.1 Song Library**

应用的首页。不需要像 Groove Studio 一样打开后直接进入编辑器。

## **Groove Player**

# **My Songs**

\+ Import Song

&#x20;Search songs...

All Songs

Favorites

Recently Played

**We Will Rock You**

Queen · 81 BPM · 48 bars

Audio synchronized

3:02

**Billie Jean**

Michael Jackson · 117 BPM · 128 bars

Audio synchronized

4:54

**Seven Nation Army**

The White Stripes · 124 BPM · 112 bars

Not synchronized

3:52

**Rock Exercise No. 1**

Teacher's arrangement · 100 BPM · 32 bars

Score only

—

4 songs · Local library

界面原型，歌曲及同步状态为示例数据。

歌曲库支持 Import Song JSON、Rename、Duplicate、Delete、Favorites、Folders、Export Song 和 Backup & Restore。

歌曲不一定要有 Audio Track。纯鼓谱也可以使用节拍器和合成鼓声进行练习。

### **3.2 Song Setup & Synchronization**

这是整个软件技术上最重要的页面。

‹ My Songs

Save & Practice

# **Song Setup**

&#x20;**Drum Score**

rock-song.json

Total bars

Time signature

4/4

&#x20;**Audio Track**

rock-song.mp3

3:24 · 4.8 MB

Preview audio

3:24

**Synchronization**

Original BPM

## **100**

First bar offset

8.00 s

Preview bar

Bar 1

Expected audio timestamp

## **8.000 s**

Tap Tempo

Set First Downbeat

交互式同步参数原型，BPM、Offset 和小节位置可以调整。波形为模拟数据，未连接实际音频。

第一版同步功能只需要：

- Import Audio：MP3、WAV、M4A（取决于浏览器支持）。
- Original BPM：允许小数，例如 119.85。
- First Downbeat：第一小节第一拍的时间。
- Tap Tempo：手动测量 BPM。
- Offset Fine-tuning：以 10ms 为单位微调。
- Preview with Click：同时播放原曲和节拍器，检查是否同步。

高级版本再支持多个 Sync Anchors、自动 Beat Detection 和 Tempo Map。

### **3.3 Song Practice**

这是日常使用频率最高的页面。

‹ Library

Rock Song

&#x20;Stage

# **Rock Song**

Intro · 4/4

# **75 BPM**

Page 1 / 6

## **1**

## **2**

## **3**

## **4**

Bar 6 / 64

Next page: Bar 13

0:12

2:34

Playback speed

50%60%75%90%100%

Bars per page

481216

**Mixer**

Song

80%

Drums

0%

Click

30%

Highlight

Count-in

Auto page turn

可交互的 Player 界面原型。可以调整速度、分页、音量、小节位置以及 Stage 显示模式。实际播放尚未实现。

我建议采用深色操作界面 + 浅色乐谱的设计。鼓谱始终保持最高对比度，其他 UI 尽量减少视觉干扰。

### **3.4 Stage Mode**

Stage Mode 专门用于 Ronnie 坐在鼓前面，看着电脑或电视屏幕演奏的场景。

# **Rock Song**

## **♩ = 100**

# **1**

# **2**

# **3**

# **4**

Verse 1

5 / 64

Page 1 / 6

Stage Mode 的原则就是：**除了演奏需要的信息，其他东西全部隐藏。**

默认每行4小节，行数根据屏幕大小调整。支持自动翻页、当前小节高亮、大号节拍指示器、Count-in 倒计时、屏幕常亮，以及可选的下一页预览。

后续可以支持 Dual Screen Mode：电脑负责控制，电视只显示鼓谱。

## **4. Score Import Pipeline**

这部分不需要在 Groove Player 中集成 AI。

**Teacher's PDF**

ChatGPT 转录

**Groove Studio**

Export Song

Song JSON

Schema Validation

Repeat Expansion

ABC Notation Generation

abc2svg Rendering

**Paginated Interactive Score**

4 bars per row

这里最重要的是制定一个稳定的、带版本号的 JSON Schema。

以后你把老师的 PDF 给我，我直接生成这个 Schema 对应的 JSON 文件。Groove Player 导入后即可生成乐谱。

如果识别有错误，可以通过 Groove Studio 修正，或者使用 Groove Player 中的基础鼓谱修正功能。

## **5. Data Format**

建议将 Score、Audio、Synchronization、Practice Settings 四类数据分开。

### **5.1 Song Score**

```
{
  "schemaVersion": 1,
  "id": "song_001",
  "title": "Rock Song",
  "artist": "",
  "arrangement": "Teacher's version",
  "bpm": 100,
  "timeSignature": [4, 4],
  "resolution": 16,
  "parts": [
    {
      "id": "part_001",
      "name": "Intro",
      "repeat": 2,
      "measures": [
        {
          "notes": {
            "hiHat": [0, 2, 4, 6, 8, 10, 12, 14],
            "snare": [4, 12],
            "kick": [0, 8]
          }
        }
      ]
    }
  ]
}
```

这是一个最小示例，最终需要与 Groove Studio 现有的格式兼容，并支持 Ghost Notes、Open Hi-hat、Accent、休止符等已有音符属性。

### **5.2 Audio Synchronization**

```
{
  "audioId": "audio_001",
  "fileName": "rock-song.mp3",
  "duration": 204.5,
  "sync": {
    "mode": "fixed",
    "originalBpm": 100,
    "firstDownbeat": 8.024,
    "anchors": []
  }
}
```

未来支持高级同步：

```
{
  "mode": "anchors",
  "anchors": [
    { "bar": 1, "time": 8.024 },
    { "bar": 17, "time": 46.412 },
    { "bar": 33, "time": 84.806 }
  ]
}
```

### **5.3 Practice Settings**

```
{
  "playbackRate": 0.75,
  "barsPerRow": 4,
  "rowsPerPage": 3,
  "autoPageTurn": true,
  "highlightMode": "measure",
  "countIn": 4,
  "loop": {
    "enabled": false,
    "startBar": 1,
    "endBar": 8
  },
  "mixer": {
    "song": 0.8,
    "drums": 0.0,
    "click": 0.3
  }
}
```

音频文件以 Blob 形式单独存储在 IndexedDB 中，不要转换成 Base64 放入 JSON。

## **6. Core Technical Architecture**

**Presentation Layer**

Library · Setup · Player · Stage

**Score Engine**

Parse · Expand · Render

**Audio Engine**

Play · Seek · Speed

**Sync Engine**

Time ↔ Beat ↔ Bar

**Practice Engine**

Loop · Count-in · Mixer

**Storage Layer**

IndexedDB · JSON Schema · Audio Blobs

### **6.1 Score Engine**

负责将 Song JSON 转换为线性播放序列。

```
const playbackSequence = [
  { bar: 1, part: "Intro", measure: 0 },
  { bar: 2, part: "Intro", measure: 1 },
  { bar: 3, part: "Intro", measure: 0 },
  { bar: 4, part: "Intro", measure: 1 }
];
```

所有 Repeat 在播放时展开，但不需要复制原始鼓谱数据。

Score Engine 同时负责 ABC Generation、SVG Rendering、Pagination、Bar Mapping 和 Note Highlight Mapping。

### **6.2 Audio Engine**

建议使用 `HTMLAudioElement` 配合 Web Audio API。

| 功能   | 实现方式                   |
| ---- | ---------------------- |
| 音乐播放 | HTMLAudioElement       |
| 调整速度 | playbackRate           |
| 保持音高 | preservesPitch         |
| 音量控制 | GainNode               |
| 鼓声音效 | AudioBufferSourceNode  |
| 节拍器  | Web Audio API          |
| 波形显示 | WaveSurfer.js 或 Canvas |
| 文件加载 | Blob URL               |

音频播放速度变化时，不需要重新生成音频文件。

### **6.3 Synchronization Engine**

**这是整个软件最关键的模块。**

音乐播放时间必须作为唯一的 Master Clock。

**Audio Master Clock**

audio.currentTime

**Synchronization Engine**

Offset · BPM · Beat Map

Score Highlight

Drum Scheduler

Click Scheduler

Automatic Page Turning

固定 BPM 模式下：

\\[ b(t)=\frac{(t-t_0)\cdot BPM}{60} \\]

对于4/4拍：

\\[ \text{bar}(t)=\left\lfloor\frac{b(t)}{4}\right\rfloor+1 \\]

\\[ \text{beat}(t)=\lfloor b(t)\rfloor\bmod4+1 \\]

其他拍号则需要根据实际 beat unit 和每小节拍数计算，尤其是6/8、12/8等复合拍号。

乐谱高亮通过 `requestAnimationFrame` 读取当前播放位置，鼓声和节拍器使用 Web Audio 的 look-ahead scheduling，不能简单地依赖 `setInterval` 播放。

没有 Audio Track 时，使用 Web Audio Clock 作为主时钟。

## **7. Repository Structure**

我建议保持 Vanilla JavaScript，不需要引入 React 或其他大型 Framework。

```
GroovePlayer/
├── index.html
├── setup.html
├── player.html
├── stage.html
├── manifest.json
├── sw.js
│
├── src/
│   ├── core/
│   │   ├── score-engine.js
│   │   ├── audio-engine.js
│   │   ├── sync-engine.js
│   │   ├── practice-engine.js
│   │   └── playback-sequence.js
│   │
│   ├── notation/
│   │   ├── abc-generator.js
│   │   ├── score-renderer.js
│   │   ├── pagination.js
│   │   └── highlight.js
│   │
│   ├── storage/
│   │   ├── database.js
│   │   ├── song-library.js
│   │   ├── audio-storage.js
│   │   └── backup.js
│   │
│   ├── ui/
│   │   ├── library.js
│   │   ├── setup.js
│   │   ├── player.js
│   │   ├── stage.js
│   │   └── waveform.js
│   │
│   └── utils/
│       ├── validation.js
│       └── time.js
│
├── styles/
├── assets/
├── vendor/
│   └── abc2svg/
├── schemas/
│   └── song-v1.schema.json
├── examples/
├── tests/
├── LICENSE
├── README.md
└── PLAN.md
```

采用 ES Modules，每个模块职责独立。UI 不直接操作底层音频调度逻辑。

## **8. Development Roadmap**

Development progress

# **0 / 37**

# **0%**

**Phase 0 — Foundation**

0/4

Create independent repository

Define Song JSON Schema

Add example songs

Verify reusable code and licenses

**Phase 1 — Score Viewer**

0/6

Import Song JSON

Validate score data

Expand repeated parts

Generate ABC notation

Render four bars per row

Implement pagination

**Phase 2 — Audio & Synchronization**

0/6

Import local audio files

Implement audio playback

Display waveform

Set original BPM and offset

Implement audio master clock

Verify synchronization

**Phase 3 — Song Practice**

0/6

Highlight current measure and beat

Automatic page turning

Playback speed control

Count-in and metronome

Independent volume controls

Loop selected bars

**Phase 4 — Stage Mode**

0/5

Full-screen score display

Responsive score scaling

Keyboard shortcuts

Screen Wake Lock

Page transition optimization

**Phase 5 — Library & PWA**

0/5

IndexedDB storage

Song library management

Backup and restore

Offline support

Installable PWA

**Phase 6 — Advanced Features**

0/5

Multiple synchronization anchors

Automatic beat detection

Dual screen mode

Automatic speed training

Multiple audio tracks

&#x20;Copy Development Checklist

按照你已经开发 Groove Studio 的经验，如果可以复用鼓谱渲染和音色播放模块，我估计 MVP 需要约10–15个有效开发日。这只是初步工作量估计，没有检查实际源码。

## **9. Keyboard Shortcuts**

因为是 Desktop-first 应用，键盘操作应该成为核心交互的一部分。

| Shortcut  | Action                    |
| --------- | ------------------------- |
| `Space`   | Play / Pause              |
| `←` / `→` | Previous / Next bar       |
| `↑` / `↓` | Previous / Next page      |
| `Home`    | Restart song              |
| `+` / `−` | Increase / Decrease speed |
| `L`       | Toggle loop               |
| `M`       | Toggle metronome          |
| `D`       | Toggle drum sound         |
| `F`       | Full screen               |
| `Esc`     | Exit Stage Mode           |
| `T`       | Tap tempo（Setup Mode）     |

## **10. MVP Acceptance Criteria**

第一版不需要做得特别复杂。只要下面这些场景全部通过，就可以发布 v1.0。

| Test            | Expected Result |
| --------------- | --------------- |
| 导入老师鼓谱 JSON     | 正确生成完整鼓谱        |
| 导入包含 Repeat 的歌曲 | 正确展开演奏顺序        |
| 导入 MP3          | 可以正常播放          |
| 设置 BPM 和 Offset | 音乐与乐谱同步         |
| 从任意小节开始         | 音乐跳转到正确位置       |
| 75% 速度播放        | 音乐、鼓声、高亮保持同步    |
| 循环4个小节          | 正确重复指定范围        |
| 播放到页面末尾         | 自动切换下一页         |
| 全屏播放            | 不显示多余的编辑工具      |
| 刷新浏览器           | 歌曲和设置不丢失        |
| 断开网络            | 已缓存应用和本地歌曲仍可使用  |

对于固定速度的歌曲，建议将可控测试音频上的同步误差目标设为50ms以内，并测试完整歌曲播放后是否产生累计漂移。

## **11. Non-goals**

第一版明确不做以下功能，防止项目不断膨胀：

- 完整的 Groove Editor 或 Song Editor。
- AI Drum Transcription。
- 内置 PDF Optical Music Recognition。
- AI 自动生成教学鼓谱。
- 云端存储和用户账户。
- 在线音乐流媒体集成。
- 原曲鼓声分离。
- 手机端专门适配。
- Electron 桌面应用打包。

这些都可以以后再考虑。

## **12. Future Extensions**

长期来看，这个软件还可以增加一些很有价值的功能。

**Automatic Beat Detection**

自动识别 BPM、Beat 和 Downbeat，减少手动同步工作。

**Dual Screen**

电脑控制播放，电视独立显示鼓谱。

**Drumless Track**

支持原曲和去鼓伴奏之间的切换。

**Practice History**

记录每首歌曲的练习时间、速度和进度。

**Multiple Arrangements**

同一首歌曲保存老师版、初级版、原曲版鼓谱，共享音频。

**MIDI Drum Input**

连接电子鼓，检测学生演奏的节奏准确度。

## **13. 最终产品生态**

## **Groove Studio**

Mobile-first

Create. Edit. Learn.

## **Groove Player**

Desktop-first

Sync. Practice. Perform.

**Common Song JSON Format**

Local-first · Offline · No account · No subscription

我建议两个项目使用相同的品牌风格，但不同的图标和界面设计。

现有 Groove Studio 最后只需要增加一个 `Export Song JSON`，如果已经支持对应的数据导出，甚至不需要再修改。

新项目需要注意原 Groove Scribe 的 GPL 许可证，以及复用的音色、abc2svg 等第三方组件各自的授权要求。目前这份 Plan 没有检查你的源码，因此数据格式、模块复用程度和技术栈属于建议方案，而不是已经验证的实现。

**我最期待的第一个 MVP 场景其实非常简单：** 你把 Ronnie 老师给的 PDF 发给我，我生成 JSON，你导入 Groove Player，再导入 MP3，调整一下 BPM 和 Offset。然后 Ronnie 坐在鼓前面，看着电视上自动翻页的鼓谱，跟着真正的歌曲打鼓。

只要这个场景实现了，新项目就已经有了独立存在的价值。