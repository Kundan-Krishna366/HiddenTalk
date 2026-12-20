"use client";
import { flushSync } from "react-dom";
import { Brand } from "@/components/Brand";
import { nanoid } from "nanoid";
import { useChatScroll } from "@/hooks/use-chat-scroll";
import { useChatViewport } from "@/hooks/use-chat-viewport";
import { api } from "@/lib/eden";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useState, useRef } from "react";
import { useUsername } from "@/hooks/use-username";
import { useRealtime } from "@/lib/realtime-client";
import { RoomPresence } from "@/components/RoomPresence";
import type { Message, Presence } from "@/lib/realtime";
import { RealtimeProvider } from "@upstash/realtime/client";

import { openSession, type RoomBootstrap } from "@/lib/open-session";

function formatTimeRemaining(seconds: number){
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2,'0')}`;
}

function formatMessageTime(timestamp: number) {
  const date = new Date(timestamp);
  return `${date.getHours().toString().padStart(2, "0")}:${date.getMinutes().toString().padStart(2, "0")}`;
}

const TYPING_TIMEOUT_MS = 2000;

function RoomTimer({ ttl, onExpired }: { ttl: number | undefined; onExpired: () => void }) {
  const [timeRemaining, setTimeRemaining] = useState(ttl ?? null);
  const lastTickAt = useRef<number | null>(null);

  useEffect(() => {
    if (timeRemaining === null) return;
    if (timeRemaining <= 0) {
      onExpired();
      return;
    }

    lastTickAt.current ??= Date.now();
    const timerId = setTimeout(() => {
      const now = Date.now();
      const elapsedSeconds = Math.max(1, Math.floor((now - (lastTickAt.current ?? now)) / 1000));
      lastTickAt.current = now;
      setTimeRemaining((remaining) => remaining === null ? null : Math.max(0, remaining - elapsedSeconds));
    }, 1000);

    return () => clearTimeout(timerId);
  }, [timeRemaining, onExpired]);

  return (
    <span className={`text-xs font-mono font-semibold sm:font-medium leading-none ${timeRemaining !== null && timeRemaining < 60 ? "text-red-500 animate-pulse" : "text-zinc-300 sm:text-white"}`}>
      {timeRemaining !== null ? formatTimeRemaining(timeRemaining) : "--:--"}
    </span>
  );
}

type VisitKey = readonly ["messages", string, string]

function RoomAccess({ roomId, draft, onDraft }: {
  roomId: string
  draft: string
  onDraft: (text: string) => void
}) {
  const router = useRouter()
  const cache = useQueryClient()
  const { username } = useUsername()
  const [queryKey] = useState<VisitKey>(() => ["messages", roomId, nanoid()])
  const [phase, setPhase] = useState<"active" | "closing" | "failed" | "closed">(
    () => cache.getQueryData(["closed", roomId]) ? "closed" : "active"
  )
  const { data, error } = useQuery({
    queryKey,
    initialData: () => cache.getQueryData<RoomBootstrap>(["created", roomId]),
    enabled: !!username && phase === "active",
    queryFn: () => openSession(username, roomId),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  })

  const closing = useRef(false)
  const liveTab = useRef<string | null>(null)
  const tab = data?.tab
  useLayoutEffect(() => {
    if (!tab) return
    liveTab.current = tab
    let disposed = false
    function leave() {
      if (closing.current) return
      void fetch(`/api/room/presence?roomId=${roomId}`, {
        method: "POST", keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tab, active: false, sequence: Number.MAX_SAFE_INTEGER }),
      }).catch(() => {})
    }
    const release = () => {
      if (disposed) return
      disposed = true
      leave()
    }
    window.addEventListener("pagehide", release)
    return () => {
      window.removeEventListener("pagehide", release)
      liveTab.current = null
      queueMicrotask(() => {
        if (liveTab.current !== tab) release()
      })
    }
  }, [roomId, tab])

  const clearRoom = useCallback(() => {
    cache.removeQueries({ queryKey: ["messages", roomId] })
    cache.removeQueries({ queryKey: ["created", roomId] })
  }, [cache, roomId])

  const finish = useCallback(() => {
    setPhase("closed")
    cache.setQueryData(["closed", roomId], true)
    clearRoom()
  }, [cache, clearRoom, roomId])

  const closeRoom = async () => {
    closing.current = true
    flushSync(() => setPhase("closing"))
    clearRoom()
    try {
      const response = await fetch(`/api/room?roomId=${roomId}`, {
        method: "DELETE", keepalive: true, signal: AbortSignal.timeout(10000),
      })
      if (!response.ok && response.status !== 404) throw new Error("Close not confirmed")
      finish()
    } catch {
      setPhase("failed")
    }
  }

  useEffect(() => {
    cache.removeQueries({ queryKey: ["created", roomId] })
    router.prefetch("/")
  }, [cache, roomId, router])

  useEffect(() => {
    if (phase === "active" && error && error.message !== "room-full") {
      router.replace(error.message === "room-closed" ? "/" : "/?error=room-unavailable")
    }
    if (phase !== "closed") return
    if (document.hidden) {
      router.replace("/")
      return
    }
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => router.replace("/"))
    })
    return () => cancelAnimationFrame(frame)
  }, [phase, error, router])

  if (error?.message === "room-full") {
    return (
      <main className="grid min-h-dvh place-content-center gap-4 bg-black p-6 text-center text-white">
        <h1 className="text-xl font-semibold">Room full</h1>
        <p className="text-sm text-zinc-300">All five spots are taken. Try again when someone leaves.</p>
        <button className="min-h-11 rounded-xl bg-white font-medium text-black" onClick={() => window.location.reload()}>Try again</button>
        <button className="min-h-11" onClick={() => router.replace("/")}>Go home</button>
      </main>
    )
  }
  if (phase === "failed") {
    return (
      <main className="grid min-h-dvh place-content-center gap-4 bg-black p-6 text-center text-white">
        <p role="alert">Couldn’t confirm that the room closed.</p>
        <button onClick={closeRoom} className="min-h-11 rounded-xl bg-white px-6 font-medium text-black">Retry closing</button>
        <button onClick={() => router.replace("/")} className="min-h-11 text-zinc-300">Leave without closing</button>
      </main>
    )
  }
  if (phase !== "active" || !data || error) return null
  return (
    <RealtimeProvider api={{ url: "/api/realtime", withCredentials: true }}>
      <RoomPage draft={draft} onDraft={onDraft} roomData={data} queryKey={queryKey} onEnd={finish} onClose={closeRoom} />
    </RealtimeProvider>
  )
}

function RoomPage({ roomData, queryKey, onEnd, onClose, draft, onDraft }: {
  draft: string
  onDraft: (text: string) => void
  roomData: RoomBootstrap
  queryKey: VisitKey
  onEnd: () => void
  onClose: () => void
}) {
  const {roomId, username} = roomData
  const router = useRouter()
  const queryClient = useQueryClient()
  const viewport = useChatViewport()
  const closeDialog = useRef<HTMLDialogElement>(null)
  const [restoreFailed, setRestoreFailed] = useState(false)
  const ended = useRef(false)
  const handleRoomExpiry = useCallback(() => {
    if (ended.current) return
    ended.current = true
    viewport.current?.setAttribute("data-departing", "")
    closeDialog.current?.close()
    onEnd()
  }, [onEnd, viewport])
  const input = draft
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [copyStatus,setCopyStatus] = useState("Copy link");
  
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const [typingUsers, setTypingUsers] = useState<Set<string>>(new Set());
  const isTypingRef = useRef(false);
  const typingStart = useRef<ReturnType<typeof setTimeout> | null>(null)
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (inputRef.current && matchMedia("(pointer: fine) and (min-width: 768px)").matches) {
      inputRef.current.focus();
    }
  }, []);

  useLayoutEffect(() => {
    const field = inputRef.current
    if (!field || CSS.supports("field-sizing", "content")) return
    field.style.height = "auto"
    field.style.height = field.scrollHeight + 2 + "px"
  }, [input])

  useLayoutEffect(() => {
    const screen = viewport.current
    const dialog = closeDialog.current
    const hideRoom = () => {
      screen?.setAttribute("data-departing", "")
      dialog?.close()
    }
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload()
    }
    const path = window.location.pathname
    const onHistoryChange = () => {
      if (window.location.pathname !== path) hideRoom()
    }
    window.addEventListener("popstate", onHistoryChange, true)
    window.addEventListener("pagehide", hideRoom)
    window.addEventListener("pageshow", restore)
    return () => {
      dialog?.close()
      window.removeEventListener("popstate", onHistoryChange, true)
      window.removeEventListener("pagehide", hideRoom)
      window.removeEventListener("pageshow", restore)
    }
  }, [viewport])

  const typingLabel = (() => {
    const names = Array.from(typingUsers)
    if (!names.length) return null
    return names.length === 1 ? names[0] + " is typing" : names.join(" and ") + " are typing"
  })()
  const { list, onScroll, jumpToLatest, beforePrepend, away } = useChatScroll(roomData.messages.at(-1)?.id, roomData.firstIndex, typingLabel)

  const sendTypingStatus = useCallback((isTyping: boolean, keepalive = false) => {
    fetch(`/api/room/typing?roomId=${roomId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sender: username, isTyping }),
      keepalive
    }).catch(() => {});
  }, [roomId, username]);

  const stopTyping = useCallback((keepalive = false) => {
    if (typingStart.current) {
      clearTimeout(typingStart.current)
      typingStart.current = null
    }
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
    if (isTypingRef.current) {
      isTypingRef.current = false;
      sendTypingStatus(false, keepalive);
    }
  }, [sendTypingStatus]);

  useEffect(() => {
    const leaveRoom = () => {
      stopTyping(true);
    };
    window.addEventListener("beforeunload", leaveRoom);
    return () => {
      window.removeEventListener("beforeunload", leaveRoom);
      leaveRoom();
    };
  }, [stopTyping]);

  const older = useMutation({
    mutationFn: async () => {
      const before = roomData.firstIndex ?? 0
      const response = await api.messages.get({ query: { roomId, before: String(before) } })
      if (response.error || !response.data) throw new Error("History unavailable")
      return response.data
    },
    onSuccess: (page) => {
      beforePrepend()
      queryClient.setQueryData<RoomBootstrap>(queryKey, old => old && ({
        ...old,
        firstIndex: page.firstIndex,
        messages: [...page.messages, ...old.messages],
      }))
    },
  })

  const acceptMessage = useCallback((message: Message) => {
    const temporary = message.sender === username && message.clientId ? `temp-${message.clientId}` : null
    queryClient.setQueryData<RoomBootstrap>(queryKey, old => {
      if (!old || old.messages.some(m => m.id === message.id)) return old
      const items = old.messages.slice()
      const index = items.findIndex(m => m.id === temporary)
      if (index === -1) items.push(message)
      else items[index] = message
      return { ...old, messages: items }
    })
    if (temporary) setFailed(previous => {
      if (!previous.has(temporary)) return previous
      const next = new Set(previous)
      next.delete(temporary)
      return next
    })
  }, [queryClient, queryKey, username])

  const { mutate: sendMessage } = useMutation({
    networkMode: "always",
    mutationFn: async ({ text, clientId }: {text: string, clientId: string}) => {
      const response = await fetch(`/api/messages?roomId=${roomId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sender: username, text, clientId }),
        signal: AbortSignal.timeout(10000),
      })
      if (response.status === 404) handleRoomExpiry()
      if (!response.ok) throw new Error("Message not confirmed")
      return (await response.json()).message as Message
    },
    onMutate: ({text, clientId}) => {
      const id = `temp-${clientId}`
      const draft = { id, sender: username, text, timestamp: Date.now(), roomId, clientId }
      queryClient.setQueryData<RoomBootstrap>(queryKey, old => {
        if (!old || old.messages.some(m => m.id === id)) return old
        return { ...old, messages: [...old.messages, draft] }
      })
      setFailed(previous => {
        if (!previous.has(id)) return previous
        const next = new Set(previous)
        next.delete(id)
        return next
      })
    },
    onSuccess: acceptMessage,
    onError: (_, {clientId}) => {
      const id = `temp-${clientId}`
      const room = queryClient.getQueryData<RoomBootstrap>(queryKey)
      if (room?.messages.some(m => m.id === id)) setFailed(previous => new Set(previous).add(id))
    },
  })

  const [presence, setPresence] = useState<Presence>()
  const {status} = useRealtime({
    channels:[roomId],
    events:["chat.message","chat.destroy","chat.typing","chat.presence"],
    onData:({event, data})=>{
      if (event === "chat.presence") {
        setPresence(last => !last || data.version > last.version ? data : last)
      }
      if(event==="chat.message"){
        acceptMessage(data)
        setTypingUsers((prev) => {
          if (!prev.has(data.sender)) return prev;
          const next = new Set(prev);
          next.delete(data.sender);
          return next;
        });
      }
      if(event==="chat.destroy"){
        handleRoomExpiry()
      }
      if(event==="chat.typing"){
        if (data.sender === username) return;
        setTypingUsers((prev) => {
          const next = new Set(prev);
          if (data.isTyping) {
            next.add(data.sender);
          } else {
            next.delete(data.sender);
          }
          return next;
        });
      }
    }
  });
   
  useEffect(() => {
    if (!typingUsers.size) return
    const timeout = setTimeout(() => setTypingUsers(new Set()), 6000)
    return () => clearTimeout(timeout)
  }, [typingUsers])

  useLayoutEffect(() => {
    const screen = viewport.current
    if (!screen) return
    let request: AbortController | undefined
    const checkRoom = async () => {
      if (ended.current) return
      request?.abort()
      if (document.hidden) {
        closeDialog.current?.close()
        screen.setAttribute("data-private", "")
        return
      }
      const controller = new AbortController()
      request = controller
      const timeout = setTimeout(() => controller.abort(), 8000)
      try {
        const response = await fetch(`/api/room/bootstrap?roomId=${roomId}`, {
          signal: controller.signal, cache: "no-store",
        })
        if (response.status === 401 || response.status === 404) return handleRoomExpiry()
        if (!response.ok) throw new Error("Could not verify room")
        const latest: Pick<RoomBootstrap, "ttl" | "messages"> = await response.json()
        if (controller !== request || document.hidden || ended.current) return
        if (latest.ttl <= 0) return handleRoomExpiry()
        const current = queryClient.getQueryData<RoomBootstrap>(queryKey)
        if (!current) return
        const ids = new Set(current.messages.map(m => m.id))
        for (const message of latest.messages) {
          if (!ids.has(message.id)) acceptMessage(message)
        }
        screen.removeAttribute("data-private")
        setRestoreFailed(false)
      } catch {
        if (request === controller && screen.hasAttribute("data-private") && !document.hidden) setRestoreFailed(true)
      } finally {
        clearTimeout(timeout)
      }
    }
    if (!document.hidden && screen.hasAttribute("data-private")) void checkRoom()
    document.addEventListener("visibilitychange", checkRoom)
    window.addEventListener("online", checkRoom)
    const timer = status === "error" || status === "disconnected" ? setTimeout(checkRoom, 800) : undefined
    return () => {
      clearTimeout(timer)
      request?.abort()
      request = undefined
      document.removeEventListener("visibilitychange", checkRoom)
      window.removeEventListener("online", checkRoom)
    }
  }, [viewport, roomId, handleRoomExpiry, acceptMessage, queryClient, queryKey, status])

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin + window.location.pathname)
      setCopyStatus("Copied")
    } catch {
      setCopyStatus("Copy failed")
    }
    setTimeout(() => {
      setCopyStatus("Copy link");
    }, 2000);
  };

  const handleSendMessage = () => {
    const trimmedInput = input.trim()
    if (!trimmedInput) return
    
    jumpToLatest()
    inputRef.current?.focus({ preventScroll: true })
    onDraft("")
    if (typingStart.current) clearTimeout(typingStart.current)
    typingStart.current = null
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current)
    isTypingRef.current = false
    sendMessage({text: trimmedInput, clientId: crypto.randomUUID()});
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      handleSendMessage()
    }
  }

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const event = e.nativeEvent as InputEvent
    if (event.inputType === "insertLineBreak" && !event.isComposing && matchMedia("(pointer: coarse)").matches) {
      handleSendMessage()
      return
    }
    onDraft(e.target.value)

    if (e.target.value.trim().length === 0) {
      stopTyping();
      return;
    }

    if (username && !isTypingRef.current && !typingStart.current) {
      typingStart.current = setTimeout(() => {
        typingStart.current = null
        isTypingRef.current = true
        sendTypingStatus(true)
      }, 200)
    }

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }
    typingTimeoutRef.current = setTimeout(() => {
      stopTyping();
    }, TYPING_TIMEOUT_MS);
  }

  return (
    <div ref={viewport} className="chat-screen fixed inset-x-0 top-0 flex h-screen h-dvh flex-col overflow-hidden bg-black text-zinc-100 font-sans selection:bg-white selection:text-black">
      {restoreFailed && (
        <button className="restore-room m-auto min-h-11 text-sm text-zinc-200" onClick={() => window.location.reload()}>
          Couldn’t reconnect. Tap to retry.
        </button>
      )}
      <dialog ref={closeDialog} aria-labelledby="close-title" className="m-auto w-[min(22rem,92vw)] max-h-[90dvh] rounded-2xl border border-zinc-700 bg-zinc-950 text-white p-5 backdrop:bg-black">
        <h2 id="close-title" className="text-lg font-semibold">Leave or close the room?</h2>
        <p className="mt-2 text-sm text-zinc-300">Leaving frees your spot. Closing ends the chat for everyone and deletes all messages.</p>
        <button className="mt-4 min-h-11 w-full rounded-lg bg-white font-medium text-black" onClick={() => {
          viewport.current?.setAttribute("data-departing", "")
          closeDialog.current?.close()
          router.replace("/")
        }}>Leave room</button>
        <div className="mt-3 flex gap-3">
          <button className="min-h-11 flex-1 rounded-lg bg-zinc-800" onClick={() => closeDialog.current?.close()}>Cancel</button>
          <button className="min-h-11 flex-1 rounded-lg bg-red-700 font-medium" onClick={onClose}>Close room</button>
        </div>
      </dialog>
      <header className="shrink-0 h-14 border-b border-zinc-900 bg-black/80 backdrop-blur-xl flex items-center justify-between px-4 md:px-6 z-20">
        <div className="flex items-center gap-2 sm:gap-6">
          <button 
            onClick={() => {
              viewport.current?.setAttribute("data-departing", "")
              router.replace("/")
            }}
            className="font-bold tracking-tight text-sm sm:text-base text-white select-none hover:opacity-85 focus:outline-none focus:ring-2 focus:ring-zinc-800 rounded px-1 -mx-1"
            aria-label="HiddenTalk Home"
          >
            <Brand />
          </button>
          
          <div className="hidden lg:flex items-center gap-2 px-2 py-1 bg-zinc-900/50 rounded border border-zinc-800">
            <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]"></div>
            <span className="text-[10px] font-mono text-zinc-400">{roomId}</span>
          </div>
        </div>

        <div className="room-actions flex items-center gap-1.5 sm:gap-2">
          <RoomPresence roomId={roomId} tab={roomData.tab} initial={roomData.presence} connected={status === "connected"} update={presence} onEnd={handleRoomExpiry} />
          <button 
            onClick={copyLink}
            aria-label={copyStatus}
            title={copyStatus}
            className="copy-action group flex items-center justify-center w-8 h-8 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-[10px] font-medium uppercase tracking-wider text-zinc-500 hover:text-white bg-zinc-900/50 hover:bg-zinc-900 rounded border border-zinc-800/50 hover:border-zinc-800 transition-all focus:outline-none focus:ring-2 focus:ring-zinc-800 relative cursor-pointer"
          >
            <svg className="w-3.5 h-3.5 text-zinc-300 group-hover:text-zinc-300" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
            <span aria-live="polite" className="copy-label ml-1.5">{copyStatus}</span>
          </button>
          
          <div className="h-4 w-px bg-zinc-900 mx-0.5"></div>

          <div className="flex flex-row sm:flex-col items-center sm:items-end gap-1 sm:gap-0 mr-0.5 sm:mr-1 select-none bg-zinc-900/30 sm:bg-transparent px-1.5 py-1 sm:px-0 sm:py-0 rounded border border-zinc-800/30 sm:border-none">
            <span className="hidden sm:inline text-[9px] uppercase font-bold text-zinc-600 tracking-widest leading-none mb-0.5">Time left</span>
            <svg className="w-3 h-3 text-zinc-500 sm:hidden" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <RoomTimer key={roomData.ttl} ttl={roomData.ttl} onExpired={handleRoomExpiry} />
          </div>

          <div className="h-4 w-px bg-zinc-900 mx-0.5"></div>

          <button 
            onClick={() => { inputRef.current?.blur(); closeDialog.current?.showModal() }}
            aria-label="Leave or close room"
            title="Leave or close room"
            className="close-action flex items-center justify-center w-8 h-8 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-[10px] font-medium uppercase tracking-wider text-red-500 hover:text-red-400 bg-red-950/20 hover:bg-red-900/30 rounded border border-red-900/30 hover:border-red-800/50 transition-all focus:outline-none focus:ring-2 focus:ring-red-900 relative cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
            <span className="hidden sm:inline ml-1.5">Close</span>
          </button>
        </div>
      </header>

      <div className="relative flex-1 min-h-0">
        <div ref={list} onScroll={onScroll} role="log" aria-label="Messages"
          className="chat-log h-full overflow-y-auto overflow-x-hidden overscroll-contain bg-black relative p-3 md:p-6">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#18181b_1px,transparent_1px),linear-gradient(to_bottom,#18181b_1px,transparent_1px)] bg-[size:4rem_4rem] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_0%,#000_70%,transparent_100%)] pointer-events-none opacity-50"></div>
        
        <div data-active={!!roomData.messages.length || undefined} className="message-stack max-w-3xl mx-auto space-y-3 sm:space-y-4 md:space-y-6 landscape:space-y-2.5 relative z-10">
          {roomData.messages.length === 0 ? (
            <div className="empty-chat flex flex-col items-center justify-center py-12 sm:py-32 text-center select-none animate-in fade-in duration-300">
              <span className="brand-mark mb-3" aria-hidden="true" />
              <h3 className="text-lg font-semibold tracking-tight text-white">Your room is ready</h3>
              <p className="text-sm text-zinc-400 mt-2 max-w-[300px] leading-relaxed">Share the link with up to four people you trust. Messages are not end-to-end encrypted.</p>
            </div>
          ) : null}

          {!!roomData.firstIndex && (
            <button className="mx-auto block min-h-11 text-sm text-zinc-400 hover:text-white"
              disabled={older.isPending} onClick={() => older.mutate()}>
              {older.isPending ? "Loading…" : older.isError ? "Retry earlier messages" : "Load earlier messages"}
            </button>
          )}
          {roomData.messages.map((msg, index) => (
            <div 
              data-grouped={index > 0 && roomData.messages[index - 1].sender === msg.sender && Math.abs(roomData.messages[index - 1].timestamp - msg.timestamp) < 60000 || undefined}
              key={msg.clientId ? msg.sender + msg.clientId : msg.id}
              className={`message-row flex gap-2 sm:gap-3 group ${msg.sender === username ? 'flex-row-reverse' : 'flex-row'}`}
            >
              <div className={`flex-shrink-0 w-7 h-7 sm:w-8 sm:h-8 rounded flex items-center justify-center text-xs font-bold border transition-colors ${
                msg.sender === username 
                  ? "bg-white text-black border-white" 
                  : "bg-zinc-950 text-zinc-400 border-zinc-800 group-hover:border-zinc-700"
              }`}>
                {msg.sender.charAt(0).toUpperCase()}
              </div>

              <div className={`flex flex-col min-w-0 max-w-[85%] sm:max-w-[80%] md:max-w-[70%] ${msg.sender === username ? 'items-end' : 'items-start'}`}>
                <div className="message-meta flex items-baseline gap-1.5 sm:gap-2 mb-0.5 sm:mb-1 px-0.5 select-none">
                  <span className={`text-xs font-semibold truncate max-w-[120px] sm:max-w-[200px] ${msg.sender === username ? "text-white" : "text-zinc-400"}`} title={msg.sender === username ? "You" : msg.sender}>
                    {msg.sender === username ? "You" : msg.sender}
                  </span>
                  <span className="text-xs font-mono text-zinc-400">{formatMessageTime(msg.timestamp)}</span>
                </div>
                
                <div className={`bubble relative px-3 py-2 sm:px-4 sm:py-2.5 rounded-lg max-w-full text-base leading-snug border [overflow-wrap:anywhere] whitespace-pre-wrap ${
                  msg.sender === username 
                    ? "bg-white text-black border-white shadow-[0_0_15px_rgba(255,255,255,0.1)]" 
                    : "bg-zinc-900/80 text-zinc-200 border-zinc-800"
                }`}>
                  {msg.text}
                  {msg.id.startsWith("temp-") && !failed.has(msg.id) && (
                    <span role="status" aria-label="Sending" className="absolute -left-5 bottom-2 text-sm text-zinc-400">◷</span>
                  )}
                </div>
                {msg.id.startsWith("temp-") && msg.clientId && failed.has(msg.id) && (
                  <button className="min-h-11 text-sm text-red-300" onClick={() => sendMessage({text: msg.text, clientId: msg.clientId!})}>
                    Unconfirmed · Retry
                  </button>
                )}
              </div>
            </div>
          ))}

          {typingLabel && (
            <div className="flex gap-2 sm:gap-3 items-end animate-in fade-in duration-200">
              <div className="flex-shrink-0 w-7 h-7 sm:w-8 sm:h-8 rounded flex items-center justify-center text-xs font-bold border bg-zinc-950 text-zinc-400 border-zinc-800">
                {Array.from(typingUsers)[0]?.charAt(0).toUpperCase()}
              </div>
              <div className="flex flex-col items-start">
                <span className="text-xs font-medium text-zinc-400 [overflow-wrap:anywhere] mb-0.5 sm:mb-1 px-0.5 select-none">
                  {typingLabel}
                </span>
                <div className="px-3 py-2.5 sm:px-4 sm:py-3 rounded-lg border bg-zinc-900/80 border-zinc-800 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 bg-zinc-500 rounded-full animate-bounce [animation-delay:-0.3s]"></span>
                  <span className="w-1.5 h-1.5 bg-zinc-500 rounded-full animate-bounce [animation-delay:-0.15s]"></span>
                  <span className="w-1.5 h-1.5 bg-zinc-500 rounded-full animate-bounce"></span>
                </div>
              </div>
            </div>
          )}

        </div>
        </div>
        {away && (
          <button type="button" onClick={jumpToLatest} className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border border-zinc-600 bg-zinc-900 text-white px-4 min-h-11 text-sm z-10 shadow-lg">
            Latest ↓
          </button>
        )}
      </div>

      <footer className="shrink-0 bg-black border-t border-zinc-900 p-4 md:p-6 z-20">
        {(status === "error" || status === "disconnected") && <div className="text-center text-xs text-amber-300">
          {status === "error" ? <button className="min-h-11" onClick={() => window.location.reload()}>Reconnect to chat</button> : "Reconnecting…"}
        </div>}
        <div className="max-w-3xl mx-auto flex gap-2 sm:gap-3 items-center">
          <textarea rows={1}
            ref={inputRef}
            maxLength={1000}
            value={input} 
            onChange={handleInputChange} 
            onKeyDown={handleKeyDown}
            enterKeyHint="send" autoComplete="off"
            placeholder="Write a message..." 
            aria-label="Message input"
            className="min-w-0 flex-1 bg-zinc-900/50 hover:bg-zinc-900 border border-zinc-800 focus:border-zinc-600 focus:bg-black rounded-lg px-3.5 sm:px-4 text-base text-white placeholder:text-zinc-400 transition-colors outline-none resize-none min-h-11 py-2.5 leading-[22px]"
          />
          <button 
            onPointerDown={event => {
              if (document.activeElement === inputRef.current) event.preventDefault()
            }}
            onClick={handleSendMessage}
            disabled={!input.trim()}
            aria-label="Send message"
            className="bg-white hover:bg-zinc-200 text-black rounded-lg transition-colors disabled:bg-zinc-800 disabled:text-zinc-600 disabled:cursor-not-allowed flex items-center justify-center w-11 h-11 sm:w-auto sm:px-4 sm:min-w-[3rem] self-end shrink-0 cursor-pointer focus:outline-none focus:ring-2 focus:ring-zinc-400 focus:ring-offset-2 focus:ring-offset-black"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19V5m-7 7 7-7 7 7" /></svg>
          </button>
        </div>
        <div className="expiry-note max-w-3xl mx-auto mt-2 sm:mt-3 text-center select-none landscape:hidden">
             <p className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wider">Messages expire when the timer ends</p>
        </div>
      </footer>
    </div>
  )
}

function RoomVisit({ roomId }: { roomId: string }) {
  const [draft, setDraft] = useState("")
  const [away, setAway] = useState(() => typeof document !== "undefined" && document.hidden)
  useLayoutEffect(() => {
    const hide = () => flushSync(() => setAway(true))
    const sync = () => document.hidden ? hide() : setAway(false)
    document.addEventListener("visibilitychange", sync)
    window.addEventListener("pagehide", hide)
    window.addEventListener("pageshow", sync)
    return () => {
      document.removeEventListener("visibilitychange", sync)
      window.removeEventListener("pagehide", hide)
      window.removeEventListener("pageshow", sync)
    }
  }, [])
  return away ? null : <RoomAccess roomId={roomId} draft={draft} onDraft={setDraft} />
}

export default function Page() {
  const { roomId } = useParams<{ roomId: string }>()
  return <RoomVisit key={roomId} roomId={roomId} />
}
