# Atlas

[English](#en) | [Español](#es)

![Atlas switching on: the 3D brain lights up, turns red when a terminal fails and goes back to blue](docs/img/atlas.webp)

<a id="en"></a>

## English

Atlas is the assistant I use every day to run my life and my projects. I talk or write to it, and everything else opens from its screen: my personal dashboard, my businesses, an office of AI agents and the terminals where I build things.

It started as Personal OS, a dashboard for news, health and money. Atlas grew around it, and now Personal OS is one of its parts.

> The screenshots and the first run use demo data. This is a clean copy of my private repository: no history, no real accounts and no personal notes.

### What opens from Atlas

| Part | What it does |
|---|---|
| **Atlas** | Voice and text assistant with a 3D brain drawn from my notes. It works with free models through OpenRouter or with Claude |
| **businessOS** | Command centre for my businesses: income, views, followers, what each agent is doing and what needs my decision |
| **Personal OS** | Personal dashboard: news and email, health and gym, projects, statistics, and finances with bank statement import |
| **Office** | A building with one team of agents per floor. Floor 1 does research and floor 4 is the video studio |
| **Terminals** | Runs Claude Code, Codex, OpenCode and PowerShell side by side, one by one or as a team, and shows which one is waiting for me |
| **Telegram** | Alerts, daily summaries and voice notes on my phone |

**businessOS**, with sample businesses:

![businessOS](docs/img/businessos.jpg)

**Personal OS**, open inside Atlas:

![Personal OS inside Atlas](docs/img/dashboard-en-atlas.jpg)

**The video studio**, one of the Office floors:

![Video studio](docs/img/estudio.jpg)

**Terminals:**

![Terminals](docs/img/terminales.jpg)

**Personal OS on the phone:** home, calories and the muscles trained this week.

![Personal OS on the phone](docs/img/movil.jpg)

**The second brain.** Each project is a nebula, and the spider walks to the note Claude is reading.

![The spider walking over the second brain](docs/img/arana.webp)

### What I've built with it

- **Automated video production.** The studio floor shows a pipeline that looks for trends, writes scripts, renders vertical videos in 3D, adds sound and schedules them. I approve the videos before they go out.
- **Most of my other projects** came out of the Terminals app. One example is a paint tester for my parents: you take a photo of a room, the AI finds the walls and you try colours on them.
- **My second brain.** Claude Code and Codex read and write the same notes, so each project keeps its status, its decisions and the mistakes not to repeat.
- **A Telegram bot** that lets me follow the agents from my phone and approve or deny what they ask for.
- **My own mods and skills for Claude Code**, in [claude-code-mods](https://github.com/pereztierradaniel-code/claude-code-mods) and [web-peluqueria-skill](https://github.com/pereztierradaniel-code/web-peluqueria-skill).

| | |
|---|---|
| ![Home](docs/img/inicio.jpg) | ![Finances inside Atlas](docs/img/finanzas-en-atlas.jpg) |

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

Atlas is at `/atlas`. The video engine and the detailed business dashboard are separate private projects, so those parts start empty. Setup details are in [docs/INSTALACION.md](docs/INSTALACION.md) (Spanish).

---

<a id="es"></a>

## Español

Atlas es el asistente que uso cada día para llevar mi vida y mis proyectos. Le hablo o le escribo, y todo lo demás se abre desde su pantalla: mi panel personal, mis negocios, una oficina de agentes de IA y las terminales donde construyo cosas.

Empezó como Personal OS, un panel de noticias, salud y dinero. Atlas creció a su alrededor y hoy Personal OS es una de sus partes.

> Las capturas y el primer arranque usan datos de demostración. Esta es una copia limpia de mi repositorio privado: sin historial, sin cuentas reales y sin notas personales.

### Qué se abre desde Atlas

| Parte | Qué hace |
|---|---|
| **Atlas** | Asistente de voz y texto con un cerebro en 3D dibujado a partir de mis notas. Funciona con modelos gratuitos de OpenRouter o con Claude |
| **businessOS** | Centro de mando de mis negocios: ingresos, visualizaciones, seguidores, qué hace cada agente y qué espera mi decisión |
| **Personal OS** | Panel personal: noticias y correo, salud y gimnasio, proyectos, estadísticas y finanzas con importación de extractos del banco |
| **Oficina** | Un edificio con un equipo de agentes en cada planta. La 1 investiga y la 4 es el estudio de vídeo |
| **Terminales** | Abre Claude Code, Codex, OpenCode y PowerShell a la vez, por separado o en equipo, y avisa de cuál me está esperando |
| **Telegram** | Avisos, resúmenes diarios y notas de voz en el móvil |

Las fotos de cada parte están [más arriba](#en).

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

Atlas está en `/atlas`. El motor de vídeo y el panel detallado de negocios son proyectos privados aparte, así que esas partes empiezan vacías. La instalación completa está en [docs/INSTALACION.md](docs/INSTALACION.md).
