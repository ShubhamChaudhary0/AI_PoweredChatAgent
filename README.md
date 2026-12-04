# AI Powered Chatbot

🚀 **Live Demo:** [https://ai-poweredchatagent.onrender.com/](https://ai-poweredchatagent.onrender.com/)

This project is a modern, full-stack AI-powered chatbot application powered by **OpenAI**, built with **Node.js + Express** on the backend and **React + Vite** on the frontend.

---

## 🏗️ Architecture & Workflow Diagram

GitHub markdown naturally renders Mermaid diagrams! Here is how every component is connected and operates:

```mermaid
flowchart TD
    subgraph Client ["🖥️ Client (React + Vite)"]
        UI["Chat Interface (App.jsx)"]
        Chips["Quick Suggestion Chips"]
        State["Message State & Auto-scroll"]
    end

    subgraph Server ["⚙️ Server (Express API)"]
        Express["Express App (server.js)"]
        ChatAPI["POST /api/chat"]
        HealthAPI["GET /api/health"]
        FallbackEngine["Local Response Engine (Fallback)"]
        StaticServe["Static Dist Server (Production)"]
    end

    subgraph External ["☁️ External Services"]
        OpenAIAPI["OpenAI Chat Completions API"]
    end

    UI -->|1. User enters query| Chips
    Chips -->|2. Sends JSON payload| ChatAPI
    
    ChatAPI -->|3a. Calls OpenAI Model with OPENAI_API_KEY| OpenAIAPI
    OpenAIAPI -->|4a. Returns AI Generated Answer| ChatAPI

    ChatAPI -.->|3b. If API Key missing or fails| FallbackEngine
    FallbackEngine -.->|4b. Returns fallback response| ChatAPI

    ChatAPI -->|5. Sends JSON response back| UI
    State -->|6. Renders response & auto-scrolls| UI

    StaticServe -. Serves React build in production .-> UI
```

---

## 🔍 How Components Work Together

### 1. 🖥️ **Frontend (`/client`)**
- **Tech Stack:** React 18, Vite, Vanilla CSS
- **`App.jsx`**: Manages interactive chat UI, instant suggestion chips, message history, loading state, copy-to-clipboard, and smooth auto-scrolling.
- **Vite Proxy:** In development, requests to `/api/*` are automatically proxied to `http://localhost:5000`.

### 2. ⚙️ **Backend (`/server`)**
- **Tech Stack:** Node.js, Express, Cors, `openai`
- **`server.js`**: Handles `/api/chat` POST requests.
  - Uses `OPENAI_API_KEY` to call OpenAI (`gpt-4o-mini` with model fallbacks) and supports conversation history and live news context.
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
   Create `.env` inside the `server/` folder:
   ```env
   OPENAI_API_KEY=your_openai_api_key_here
   PORT=5000
   ```

3. **Start both Server & Client concurrently:**
   ```bash
   npm install
   npm run dev
   ```

4. Open `http://localhost:3000` in your browser!
