# AI Powered Chatbot

🚀 **Live Demo:** [https://ai-poweredchatagent.onrender.com/](https://ai-poweredchatagent.onrender.com/)

This project is a modern, full-stack AI-powered chatbot application powered by **Groq / OpenAI**, built with **Node.js + Express** on the backend and **React + Vite** on the frontend.

---

## 🏗️ Architecture & Workflow Diagram

GitHub markdown naturally renders Mermaid diagrams! Here is how every component is connected and operates:

```mermaid
flowchart TD
    subgraph Client ["🖥️ Client (React + Vite)"]
        UI["Chat Interface (App.jsx)"]
        Markdown["Markdown & Code Renderer"]
        State["Conversation History & Auto-scroll"]
    end

    subgraph Server ["⚙️ Server (Express API)"]
        Express["Express App (server.js)"]
        ChatAPI["POST /api/chat"]
        HealthAPI["GET /api/health"]
        NewsHelper["Live News RSS Context (Optional)"]
        StaticServe["Static Dist Server (Production)"]
    end

    subgraph External ["☁️ External Services"]
        LLMAPI["Groq / OpenAI Chat Completions API"]
    end

    UI -->|1. User enters query + history| ChatAPI
    ChatAPI -.->|2a. Current affairs context| NewsHelper
    ChatAPI -->|2b. Calls AI Model with API Key| LLMAPI
    LLMAPI -->|3. Returns AI Generated Answer| ChatAPI
    ChatAPI -->|4. Sends JSON response back| UI
    State -->|5. Updates history| UI
    Markdown -->|6. Formats code, tables & text| UI

    StaticServe -. Serves React build in production .-> UI
```

---

## 🔍 How Components Work Together

### 1. 🖥️ **Frontend (`/client`)**
- **Tech Stack:** React 18, Vite, Vanilla CSS
- **`App.jsx`**: Manages interactive chat UI, conversation history, Markdown/code/table rendering, loading state, copy-to-clipboard, and smooth auto-scrolling.
- **Vite Proxy:** In development, requests to `/api/*` are automatically proxied to `http://localhost:5000`.

### 2. ⚙️ **Backend (`/server`)**
- **Tech Stack:** Node.js, Express, Cors, `openai`
- **`server.js`**: Handles `/api/chat` POST requests.
  - Supports both **Groq** (`gsk_...` auto-detected) and **OpenAI** (`sk-...`) via `OPENAI_API_KEY` or `GROQ_API_KEY`, with model fallbacks, conversation history, and live Google News RSS context for current affairs queries.
  - In Production (e.g. Render), Express serves static build assets from `client/dist`.

### 3. ☁️ **Deployment (Render)**
- Configured for single-service full-stack deployment on **Render.com**.
- **Build Command:** `npm run build` *(Installs packages & builds Vite client)*
- **Start Command:** `npm start` *(Starts Express server)*

---

## 🛠️ Run Locally

1. **Clone the repo:**
   ```bash
   git clone https://github.com/ShubhamChaudhary0/AI_PoweredChatAgent.git
   cd AI_PoweredChatAgent
   ```

2. **Set up Environment Variables:**
   Create `.env` inside the `server/` folder (works with Groq or OpenAI):
   ```env
   OPENAI_API_KEY=your_groq_or_openai_api_key_here
   OPENAI_BASE_URL=https://api.groq.com/openai/v1
   OPENAI_MODEL=openai/gpt-oss-120b
   PORT=5000
   ```

3. **Start both Server & Client concurrently:**
   ```bash
   npm install
   npm run dev
   ```

4. Open `http://localhost:3000` in your browser!
