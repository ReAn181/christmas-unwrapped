import test from "node:test";import assert from "node:assert/strict";import {score,rank,pathBetween,expired,normalizeName,validatePuzzle} from "../lib/game.mjs";
test("hint only penalizes solved word",()=>assert.equal(score(["a","a","b"],["a","c"]),17));
test("ranking uses score then time then hints",()=>{assert.ok(rank({score:20,timeToScore:9,hints:1},{score:20,timeToScore:10,hints:0})<0);assert.equal(rank({score:20,timeToScore:9,hints:1},{score:20,timeToScore:9,hints:1}),0)});
test("straight and reverse paths",()=>{assert.deepEqual(pathBetween([2,2],[0,0]),[[2,2],[1,1],[0,0]]);assert.equal(pathBetween([0,0],[1,2]),null);assert.equal(pathBetween([-1,0],[1,0]),null)});
test("deadline inclusive",()=>assert.equal(expired({deadline:100},100),true));
test("normalized duplicate names",()=>assert.equal(normalizeName("  Jane   Doe "), "jane doe"));
test("reject invalid puzzle",()=>assert.throws(()=>validatePuzzle([],[])));
