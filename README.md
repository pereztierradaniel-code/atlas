# Personal OS

[English](#en) | [Español](#es)

![The video studio floor in the Office](docs/img/estudio.jpg)

<a id="en"></a>

## English

Personal OS is the app I use every day to run my life and my projects. It started as a dashboard for news, health and money. Then I added an assistant, an office of AI agents and a terminal manager, and it became the place where I build almost everything else.

> The screenshots and the first run use demo data. This is a clean copy of my private repository: no history, no real accounts and no personal notes.

### What's inside

| App | What it does |
|---|---|
| **Dashboard** | Home, news and email, health and gym, projects, statistics, and finances with bank statement import |
| **Atlas** | Voice and text assistant with a 3D brain. It works with free models through OpenRouter or with Claude |
| **Office** | A building with one team of agents per floor. Floor 1 does research and floor 4 is the video studio |
| **Terminals** | Runs Claude Code, Codex, OpenCode and PowerShell side by side, one by one or as a team, and shows which one is waiting for me |
| **Brain** | A live 3D view of my second brain, the Obsidian notes I share with the agents |
| **Telegram** | Alerts, daily summaries and voice notes on my phone |

![Terminals](docs/img/terminales.jpg)

### What I've built with it

- **Automated video production.** The studio floor shows a pipeline that looks for trends, writes scripts, renders vertical videos in 3D, adds sound and schedules them. I approve the videos before they go out.
- **Most of my other projects** came out of the Terminals app. One example is a paint tester for my parents: you take a photo of a room, the AI finds the walls and you try colours on them.
- **My second brain.** Claude Code and Codex read and write the same notes, so each project keeps its status, its decisions and the mistakes not to repeat.
- **A Telegram bot** that lets me follow the agents from my phone and approve or deny what they ask for.
- **My own mods and skills for Claude Code**, in [claude-code-mods](https://github.com/pereztierradaniel-code/claude-code-mods) and [web-peluqueria-skill](https://github.com/pereztierradaniel-code/web-peluqueria-skill).

| | |
|---|---|
| ![Home](docs/img/inicio.jpg) | ![Finances](docs/img/finanzas.jpg) |
| ![Brain](docs/img/cerebro.jpg) | ![Research floor](docs/img/oficina.jpg) |

### How it was made

I decide what it has to do and how it should look, and I test it by using it every day. Claude Code writes most of the code under my direction.

- **Stack:** React 19, TypeScript, Vite, Hono, SQLite (`node:sqlite`), Three.js, Electron, Vitest
- **Tests:** 1,940 automated tests in 132 files
- **Privacy:** data is stored locally, the server only listens on your own computer by default, and API keys never reach the browser

### Run it

You need Node.js 22.13 or later. It was built for Windows, and the interface is in Spanish.

```bash
npm install
npm run dev      # http://127.0.0.1:5173, starts with demo data
npm test
```

The video studio floor is included, but the video engine is a separate private project. Setup details are in [docs/INSTALACION.md](docs/INSTALACION.md) (Spanish).

---

<a id="es"></a>

## Español

Personal OS es la app que uso cada día para llevar mi vida y mis proyectos. Empezó como un panel de noticias, salud y dinero. Después le añadí un asistente, una oficina de agentes de IA y un gestor de terminales, y hoy es el sitio desde el que construyo casi todo lo demás.

> Las capturas y el primer arranque usan datos de demostración. Esta es una copia limpia de mi repositorio privado: sin historial, sin cuentas reales y sin notas personales.

### Qué incluye

| App | Qué hace |
|---|---|
| **Panel** | Inicio, noticias y correo, salud y gimnasio, proyectos, estadísticas y finanzas con importación de extractos del banco |
| **Atlas** | Asistente de voz y texto con un cerebro en 3D. Funciona con modelos gratuitos de OpenRouter o con Claude |
| **Oficina** | Un edificio con un equipo de agentes en cada planta. La 1 investiga y la 4 es el estudio de vídeo |
| **Terminales** | Abre Claude Code, Codex, OpenCode y PowerShell a la vez, por separado o en equipo, y avisa de cuál me está esperando |
| **Cerebro** | Vista 3D en directo de mi segundo cerebro, las notas de Obsidian que comparto con los agentes |
| **Telegram** | Avisos, resúmenes diarios y notas de voz en el móvil |

### Qué he creado con él

- **Producción de vídeos automatizada.** La planta del estudio enseña un proceso que busca tendencias, escribe guiones, genera vídeos verticales en 3D, les pone sonido y los programa. Yo apruebo los vídeos antes de que salgan.
- **La mayoría de mis otros proyectos** han salido de la app Terminales. Un ejemplo es un probador de pintura para mis padres: haces una foto de la habitación, la IA encuentra las paredes y pruebas colores.
- **Mi segundo cerebro.** Claude Code y Codex leen y escriben las mismas notas, así que cada proyecto guarda su estado, sus decisiones y los fallos que no hay que repetir.
- **Un bot de Telegram** para seguir a los agentes desde el móvil y aprobar o rechazar lo que piden.
- **Mis propios mods y skills para Claude Code**, en [claude-code-mods](https://github.com/pereztierradaniel-code/claude-code-mods) y [web-peluqueria-skill](https://github.com/pereztierradaniel-code/web-peluqueria-skill).

### Cómo está hecho

Yo decido qué tiene que hacer y cómo se ve, y lo pruebo usándolo a diario. Claude Code escribe la mayor parte del código bajo mi dirección.

- **Tecnologías:** React 19, TypeScript, Vite, Hono, SQLite (`node:sqlite`), Three.js, Electron, Vitest
- **Pruebas:** 1.940 pruebas automáticas en 132 archivos
- **Privacidad:** los datos se guardan en local, el servidor solo escucha en tu propio equipo por defecto y las claves nunca llegan al navegador

### Cómo probarlo

Hace falta Node.js 22.13 o superior. Está pensado para Windows y la interfaz está en español.

```bash
npm install
npm run dev      # http://127.0.0.1:5173, arranca con datos de demostración
npm test
```

La planta del estudio está incluida, pero el motor de vídeo es un proyecto privado aparte. La instalación completa está en [docs/INSTALACION.md](docs/INSTALACION.md).
