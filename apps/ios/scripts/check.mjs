import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
const safety = runInNewContext(readFileSync(new URL("../Resources/safety.js", import.meta.url),"utf8")+";ASAD");
let count = 0;
for (const [a,b,c] of [
  ["학생 3명은 제외합니다","3 students can enter","학생 3명은 들어갈 수 있습니다"],
  ["촬영 금지","Take photos","촬영하세요"],
  ["기한은 3개월입니다.","The period is 3 days.","기한은 3일입니다."],
  ["성인 2명, 아동 3명","Adults 3, children 2","성인 3명 아동 2명"],
  ["안녕하세요","Hello",""],
  ["안녕하세요","Hello","Hello"],
  ["안녕하세요","<script>","안녕하세요"],
  ["안녕하세요","https://example.org","안녕하세요"],
  ["이민수 교수님이 옵니다","Professor Lee is coming","이민수 교수님이 옵니다"],
  ["안녕하세요","Hello","안녕하세요 50원"],
  ["안녕하세요","안녕하세요","안녕하세요"],
  ["안녕하세요","", ""],
  ["안녕하세요","Hello","안녕하세요\uFFFD"],
  ["가".repeat(501),"Hello","안녕하세요"],
  ["", "Hello", ""],
]) {
  for (const fixed of [true,false]) {
    assert.ok(safety.assess(a,b,"ko-KR","en-US",c,fixed).length > 0, String(count));
    count++;
  }
}
for (const [from,to] of [["ko-KR","en-US"],["en-US","ko-KR"]]) {
  const pairs = safety.phrases(from,to);
  const pass = pairs.filter(([a,b])=>safety.assess(a,b,from,to,"",true).length === 0);
  assert.ok(pass.length);
  for (const [a,b] of pass) assert.ok(safety.assess(a,b+"!",from,to,"",true).length);
  console.log(from, "verified",pass.length,"of",pairs.length);
}
assert.equal(safety.assess("안녕하세요","Hello","ko-KR","en-US","안녕하세요",false).length,0);
console.log(count,"negative checks");
