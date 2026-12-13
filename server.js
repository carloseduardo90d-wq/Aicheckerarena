import "dotenv/config";
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "30kb" }));
app.use("/api/", rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: "draft-8", legacyHeaders: false }));
app.use(express.static(path.join(__dirname, "public")));

const openai = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;
const gemini = process.env.GEMINI_API_KEY ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }) : null;

const EMPTY = ".";
const DIRECTIONS = [[-1,-1],[-1,1],[1,-1],[1,1]];
const inside = (r,c) => r >= 0 && r < 8 && c >= 0 && c < 8;
const colorOf = p => p === "w" || p === "W" ? "white" : p === "b" || p === "B" ? "black" : null;
const isKing = p => p === "W" || p === "B";
const opponent = color => color === "white" ? "black" : "white";
const pieceFor = color => color === "white" ? "w" : "b";
const coord = (r,c) => `${"abcdefgh"[c]}${8-r}`;
const parseCoord = s => ({ r: 8 - Number(s[1]), c: "abcdefgh".indexOf(s[0]) });

function validateBoard(board) {
  if (!Array.isArray(board) || board.length !== 8 ||
      board.some(row => !Array.isArray(row) || row.length !== 8 ||
        row.some(p => ![".", "w", "b", "W", "B"].includes(p)))) {
    throw new Error("Tabuleiro inválido.");
  }
  return board.map(row => [...row]);
}

function captureOptions(board, r, c, piece, visited) {
  const color = colorOf(piece);
  const opts = [];
  if (isKing(piece)) {
    for (const [dr,dc] of DIRECTIONS) {
      let nr = r + dr, nc = c + dc;
      while (inside(nr,nc) && board[nr][nc] === EMPTY) { nr += dr; nc += dc; }
      if (!inside(nr,nc) || colorOf(board[nr][nc]) !== opponent(color)) continue;
      const enemyR = nr, enemyC = nc;
      nr += dr; nc += dc;
      while (inside(nr,nc) && board[nr][nc] === EMPTY) {
        const landing = `${nr},${nc}`;
        if (!visited.has(landing)) opts.push({ r: nr, c: nc, er: enemyR, ec: enemyC });
        nr += dr; nc += dc;
      }
    }
  } else {
    for (const [dr,dc] of DIRECTIONS) {
      const er = r + dr, ec = c + dc, nr = r + 2*dr, nc = c + 2*dc;
      if (inside(nr,nc) && colorOf(board[er]?.[ec] ?? EMPTY) === opponent(color) && board[nr][nc] === EMPTY) {
        const landing = `${nr},${nc}`;
        if (!visited.has(landing)) opts.push({ r: nr, c: nc, er, ec });
      }
    }
  }
  return opts;
}

function allCaptureSequences(board, color) {
  const sequences = [];
  function walk(pos, r, c, piece, path, captured, visited) {
    const opts = captureOptions(pos, r, c, piece, visited);
    if (!opts.length) {
      if (captured > 0) sequences.push({ path, captures: captured });
      return;
    }
    for (const o of opts) {
      const next = pos.map(row => [...row]);
      next[r][c] = EMPTY;
      next[o.er][o.ec] = EMPTY;
      next[o.r][o.c] = piece;
      const key = `${o.r},${o.c}`;
      const nextVisited = new Set(visited);
      nextVisited.add(key);
      walk(next, o.r, o.c, piece, [...path, {r:o.r,c:o.c}], captured + 1, nextVisited);
    }
  }
  for (let r=0;r<8;r++) for (let c=0;c<8;c++) {
    const p = board[r][c];
    if (colorOf(p) !== color) continue;
    walk(board, r, c, p, [{r,c}], 0, new Set([`${r},${c}`]));
  }
  return sequences;
}

function notation(path, capture) {
  return path.map(p => coord(p.r,p.c)).join(capture ? "x" : "-");
}

function legalMoves(board, color) {
  const captures = allCaptureSequences(board, color);
  if (captures.length) {
    const max = Math.max(...captures.map(s => s.captures));
    return captures.filter(s => s.captures === max).map(s => notation(s.path, true));
  }
  const moves = [];
  for (let r=0;r<8;r++) for (let c=0;c<8;c++) {
    const p = board[r][c];
    if (colorOf(p) !== color) continue;
    if (isKing(p)) {
      for (const [dr,dc] of DIRECTIONS) {
        let nr=r+dr, nc=c+dc;
        while (inside(nr,nc) && board[nr][nc] === EMPTY) {
          moves.push(`${coord(r,c)}-${coord(nr,nc)}`);
          nr+=dr; nc+=dc;
        }
      }
    } else {
      const dr = color === "white" ? -1 : 1;
      for (const dc of [-1,1]) {
        const nr=r+dr, nc=c+dc;
        if (inside(nr,nc) && board[nr][nc] === EMPTY) moves.push(`${coord(r,c)}-${coord(nr,nc)}`);
      }
    }
  }
  return moves;
}

function applyMove(board, move, color) {
  const capture = move.includes("x");
  const pathStrings = move.split(capture ? "x" : "-");
  const path = pathStrings.map(parseCoord);
  const next = board.map(row => [...row]);
  let piece = next[path[0].r][path[0].c];
  if (colorOf(piece) !== color) throw new Error("A peça inicial não pertence ao jogador da vez.");
  for (let i=0;i<path.length-1;i++) {
    const a=path[i], b=path[i+1];
    if (Math.abs(b.r-a.r) !== Math.abs(b.c-a.c)) throw new Error("Movimento fora da diagonal.");
    if (capture) {
      const dr=Math.sign(b.r-a.r), dc=Math.sign(b.c-a.c);
      let rr=a.r+dr, cc=a.c+dc, found=null;
      while (rr!==b.r && cc!==b.c) {
        if (next[rr][cc] !== EMPTY) {
          if (colorOf(next[rr][cc]) !== opponent(color) || found) throw new Error("Captura inválida.");
          found={r:rr,c:cc};
        }
        rr+=dr; cc+=dc;
      }
      if (!found) throw new Error("Nenhuma peça foi capturada.");
      next[found.r][found.c]=EMPTY;
    }
    next[a.r][a.c]=EMPTY;
    if (next[b.r][b.c] !== EMPTY) throw new Error("Casa de destino ocupada.");
    next[b.r][b.c]=piece;
  }
  const end=path[path.length-1];
  if (piece==="w" && end.r===0) piece="W";
  if (piece==="b" && end.r===7) piece="B";
  next[end.r][end.c]=piece;
  return next;
}

function boardCounts(board) {
  let white=0, black=0, whiteKings=0, blackKings=0;
  for (const row of board) for (const p of row) {
    if (p==="w" || p==="W") { white++; if(p==="W") whiteKings++; }
    if (p==="b" || p==="B") { black++; if(p==="B") blackKings++; }
  }
  return { white, black, whiteKings, blackKings };
}

function positionHash(board, turn) {
  return board.map(row=>row.join("")).join("/") + ":" + turn;
}

async function askOpenAI(prompt) {
  if (!openai) throw new Error("OPENAI_API_KEY não configurada no servidor.");
  const response = await openai.responses.create({
    model: process.env.OPENAI_MODEL || "gpt-6.2-sol",
    instructions: "Você é um jogador competitivo de Damas Brasileiras 8x8. Analise apenas a posição e escolha uma jogada da lista legal. Responda somente JSON válido: {\"move\":\"...\",\"reason\":\"...\"}. Nunca invente coordenadas.",
    input: prompt
  });
  return response.output_text || "";
}

async function askGemini(prompt) {
  if (!gemini) throw new Error("GEMINI_API_KEY não configurada no servidor.");
  const response = await gemini.interactions.create({
    model: process.env.GEMINI_MODEL || "gemini-3.8-flash",
    system_instruction: "Você é um jogador competitivo de Damas Brasileiras 8x8. Analise apenas a posição e escolha uma jogada da lista legal. Responda somente JSON válido: {\"move\":\"...\",\"reason\":\"...\"}. Nunca invente coordenadas.",
    input: prompt,
    generation_config: { temperature: 0.4, max_output_tokens: 180 }
  });
  return response.output_text || "";
}

function extractChoice(text, allowed) {
  let candidate = "";
  let reason = "";
  const match = text.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const parsed = JSON.parse(match[0]);
      candidate = String(parsed.move || "").trim().toLowerCase();
      reason = String(parsed.reason || "").trim().slice(0,180);
    } catch {}
  }
  if (!allowed.includes(candidate)) {
    const lower = text.toLowerCase();
    candidate = allowed.find(m => lower.includes(m.toLowerCase())) || "";
  }
  return { move: allowed.includes(candidate) ? candidate : null, reason };
}

app.get("/api/health", (_req,res) => {
  res.json({
    ok: true,
    providers: {
      openai: Boolean(process.env.OPENAI_API_KEY),
      gemini: Boolean(process.env.GEMINI_API_KEY)
    }
  });
});

app.post("/api/move", async (req,res) => {
  try {
    const board = validateBoard(req.body?.board);
    const turn = req.body?.turn;
    const quietPly = Number(req.body?.quietPly || 0);
    if (!["white","black"].includes(turn)) return res.status(400).json({error:"Turno inválido."});
    const allowed = legalMoves(board, turn);
    if (!allowed.length) return res.status(200).json({
      done:true, winner:opponent(turn), message:`${turn==="white"?"ChatGPT":"Gemini"} ficou sem jogadas.`
    });
    if (quietPly >= 80) return res.status(200).json({done:true, draw:true, message:"Empate por sequência longa sem captura."});

    const provider = turn === "white" ? "openai" : "gemini";
    const boardText = board.map((row,r)=>`${8-r} ${row.map(p=>p==="."?"·":p).join(" ")}`).join("\n");
    const prompt = [
      `É a vez de ${provider==="openai"?"ChatGPT (brancas)":"Gemini (pretas)"}.`,
      `Tabuleiro (linhas 8 até 1; colunas a até h):\n${boardText}`,
      `Jogadas legais disponíveis: ${allowed.join(", ")}`,
      "Escolha a melhor jogada estratégica. A resposta precisa conter exatamente uma das jogadas listadas.",
      'Formato obrigatório: {"move":"jogada-exata","reason":"explicação curta em português"}'
    ].join("\n\n");

    const raw = provider === "openai" ? await askOpenAI(prompt) : await askGemini(prompt);
    let choice = extractChoice(raw, allowed);
    let fallback = false;
    if (!choice.move) {
      choice = { move: allowed[0], reason:"O modelo não retornou uma jogada válida; o árbitro selecionou a primeira jogada legal." };
      fallback = true;
    }
    const nextBoard = applyMove(board, choice.move, turn);
    const capture = choice.move.includes("x");
    res.json({
      done:false, provider, move:choice.move, reason:choice.reason || "Jogada escolhida pela IA.",
      fallback, board:nextBoard, nextTurn:opponent(turn), capture,
      counts:boardCounts(nextBoard), legalCount:allowed.length
    });
  } catch (error) {
    console.error("Erro em /api/move:", error?.message || error);
    res.status(502).json({error:error?.message || "Falha ao consultar a IA."});
  }
});

app.listen(PORT, () => console.log(`AI Checkers Arena em http://localhost:${PORT}`));
