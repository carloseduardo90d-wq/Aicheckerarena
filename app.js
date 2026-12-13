const $ = id => document.getElementById(id);
const initialBoard = () => {
  const b = Array.from({length:8},()=>Array(8).fill("."));
  for(let r=0;r<3;r++) for(let c=0;c<8;c++) if((r+c)%2===1) b[r][c]="b";
  for(let r=5;r<8;r++) for(let c=0;c<8;c++) if((r+c)%2===1) b[r][c]="w";
  return b;
};
const clone = b => b.map(row=>[...row]);
const coord = (r,c) => `${"abcdefgh"[c]}${8-r}`;
const state = {
  board: initialBoard(), turn:"white", quietPly:0, history:[], snapshots:[],
  lastMove:null, reason:"Inicie a partida para ver a análise da IA.", done:false
};
function countPieces() {
  let w=0,b=0;
  for(const row of state.board) for(const p of row) {
    if(p==="w"||p==="W")w++;
    if(p==="b"||p==="B")b++;
  }
  return {w,b};
}
function render() {
  const boardEl=$("board");
  boardEl.innerHTML="";
  for(let r=0;r<8;r++) for(let c=0;c<8;c++) {
    const p=state.board[r][c];
    const sq=document.createElement("div");
    sq.className=`square ${(r+c)%2===0?"light":"dark"}`;
    sq.setAttribute("role","gridcell");
    sq.setAttribute("aria-label",`${coord(r,c)} ${p==="."?"vazia":p}`);
    if(state.lastMove) {
      const parts=state.lastMove.split(/[x-]/);
      if(parts.includes(coord(r,c)))sq.classList.add("last");
    }
    if(p!==".") {
      const piece=document.createElement("div");
      piece.className=`piece ${p.toLowerCase()==="w"?"white":"black"} ${p===p.toUpperCase()?"king":""}`;
      sq.append(piece);
    }
    boardEl.append(sq);
  }
  const counts=countPieces();
  $("whiteCount").textContent=counts.w;
  $("blackCount").textContent=counts.b;
  $("whitePlayer").classList.toggle("active",!state.done&&state.turn==="white");
  $("blackPlayer").classList.toggle("active",!state.done&&state.turn==="black");
  $("status").textContent=state.done?"Partida encerrada":`Vez do ${state.turn==="white"?"ChatGPT":"Gemini"}`;
  $("turnPill").textContent=state.done?"FINALIZADA":state.turn==="white"?"BRANCAS":"PRETAS";
  $("lastMove").textContent=state.lastMove || "A partida ainda não começou";
  $("reason").textContent=state.reason;
  $("moveNumber").textContent=state.history.length?`Lance ${state.history.length}`:"—";
  $("historyCount").textContent=`${state.history.length} lance${state.history.length===1?"":"s"}`;
  $("history").innerHTML="";
  if(!state.history.length) {
    const li=document.createElement("li");li.className="empty";li.textContent="Nenhuma jogada registrada."; $("history").append(li);
  } else {
    state.history.forEach((item,i)=>{
      const li=document.createElement("li");
      const who=document.createElement("span");
      const move=document.createElement("span");
      who.textContent=`${i+1}. ${item.player}`;
      move.textContent=item.move;
      li.append(who,move);$("history").append(li);
    });
  }
  $("backBtn").disabled=state.snapshots.length===0;
  $("nextBtn").disabled=state.done;
  $("nextBtn").innerHTML=state.done?"Partida encerrada":'Próxima jogada <span>→</span>';
}
async function nextMove() {
  if(state.done)return;
  $("nextBtn").disabled=true;
  $("status").textContent=`Pensando: ${state.turn==="white"?"ChatGPT":"Gemini"}…`;
  $("hint").textContent="A IA está analisando as jogadas legais.";
  try {
    const response=await fetch("/api/move",{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({board:state.board,turn:state.turn,quietPly:state.quietPly})
    });
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||"Erro ao consultar a API.");
    if(data.done) {
      state.done=true;
      state.reason=data.message;
      $("hint").textContent=data.draw?"Empate.":"Vitória de "+(data.winner==="white"?"ChatGPT":"Gemini")+".";
      render();return;
    }
    state.snapshots.push({
      board:clone(state.board),turn:state.turn,quietPly:state.quietPly,
      history:[...state.history],lastMove:state.lastMove,reason:state.reason,done:state.done
    });
    state.board=data.board;
    state.history.push({player:data.provider==="openai"?"ChatGPT":"Gemini",move:data.move});
    state.lastMove=data.move;
    state.reason=(data.reason||"Jogada escolhida pela IA.")+(data.fallback?" (jogada legal automática de segurança)":"");
    state.quietPly=data.capture?0:state.quietPly+1;
    state.turn=data.nextTurn;
    $("hint").textContent=data.capture?"Captura realizada. Confira o tabuleiro e avance quando quiser.":"Jogada concluída. Avance para a resposta da outra IA.";
    render();
  } catch(error) {
    $("status").textContent="Não foi possível jogar";
    $("hint").textContent=error.message;
    $("nextBtn").disabled=false;
  }
}
function goBack() {
  const previous=state.snapshots.pop();
  if(!previous)return;
  Object.assign(state,previous);
  render();
  $("hint").textContent="Última jogada desfeita.";
}
function restart() {
  state.board=initialBoard();state.turn="white";state.quietPly=0;
  state.history=[];state.snapshots=[];state.lastMove=null;state.reason="Inicie a partida para ver a análise da IA.";
  state.done=false;$("hint").textContent="Partida reiniciada. ChatGPT começa com as brancas.";render();
}
$("nextBtn").addEventListener("click",nextMove);
$("backBtn").addEventListener("click",goBack);
$("restartBtn").addEventListener("click",restart);
render();
fetch("/api/health").then(r=>r.json()).then(data=>{
  if(!data.providers.openai||!data.providers.gemini) {
    $("hint").textContent="Configure OPENAI_API_KEY e GEMINI_API_KEY no arquivo .env do servidor.";
  }
}).catch(()=>{});
