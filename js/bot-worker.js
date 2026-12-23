import { chooseMove } from './ai.js';
onmessage = ({ data: { id, g, level } }) => postMessage({ id, move: chooseMove(g, level) });
