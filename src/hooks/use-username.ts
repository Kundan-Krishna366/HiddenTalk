import { useEffect, useState } from "react"

const ADJECTIVES = [
  "Glitchy",
  "Secret",
  "Rogue",
  "Spicy",
  "Hidden",
  "Neon",
  "Silent",
  "Toxic",
  "Lucky",
  "Fuzzy",
  "Salty",
  "Crypto"
];

const NOUNS = [
  "Alien",
  "Agent",
  "Hacker",
  "Ghost",
  "Bot",
  "Ninja",
  "Pixel",
  "Shadow",
  "Vibe",
  "Sushi",
  "Panda",
  "Samurai"
];

const STORAGE_KEY = "chat_username"

const generateUsername = () => {
   const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)]
   const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)]
   return `${adj}${noun}`
}

export const useUsername = () => {
    const [username, setUsername] = useState("")
    
    useEffect(() => {
        const load = () => {
            const generated = generateUsername()
            try {
                const stored = sessionStorage.getItem(STORAGE_KEY)
                if (stored && /^[A-Za-z][A-Za-z0-9_-]{0,29}$/.test(stored)) return stored
                sessionStorage.setItem(STORAGE_KEY, generated)
            } catch {
                // A browser that blocks session storage can still join a chat.
            }
            return generated
        }
        const initialize = () => setUsername(load())
        initialize()
    },[])
    
    return {username};
}
