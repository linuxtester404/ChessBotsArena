const pieces: Record<string, string> = {
  K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
  k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟',
}

export function boardFromFen(fen: string): string[][] | null {
  const ranks = (fen.split(' ')[0] ?? '').split('/')
  if (ranks.length !== 8) return null
  const board = ranks.map((rank) => {
    const cells: string[] = []
    for (const token of rank) {
      if (/^[1-8]$/.test(token)) cells.push(...Array(Number(token)).fill(''))
      else if (pieces[token]) cells.push(token)
      else return []
    }
    return cells
  })
  return board.every((rank) => rank.length === 8) ? board : null
}

export function ChessBoard({ fen, label }: { fen: string; label: string }) {
  const board = boardFromFen(fen)
  if (!board) return <div className="board-unavailable" role="status">Position unavailable.</div>
  return <div className="chess-board" role="img" aria-label={label}>{board.flatMap((row, rank) => row.map((piece, file) => <span className={(rank + file) % 2 ? 'dark' : 'light'} aria-hidden="true" key={`${rank}-${file}`}>{piece ? pieces[piece] : ''}</span>))}</div>
}
