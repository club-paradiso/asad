// The small general models conflate a boarding pass with a gate.
// Accept only complete templates, including the optional gate number.
// A changed terminal, correction, condition or negation must never be cut off.
export function airportPhrase(text: string, source: string, target: string) {
  if (source === "ko-KR" && target === "en-US") {
    const ko = text.trim().replace(/\s+/g, "").replace(/[?.!。？！]+$/, "");
    const gate = /^(?:([A-Za-z]?\d{1,3}[A-Za-z]?)번?)?(탑승구|탑승게이트|게이트)(.+)$/.exec(ko);
    if (gate) {
      const name = gate[1] ? "gate " + gate[1].toUpperCase() :
        gate[2] === "게이트" ? "the gate" : "the boarding gate";
      if (/^(?:가|는|이|은)?어디(?:예요|에요|인가요|죠|에있나요|에있어요|에있습니까)$/.test(gate[3])) {
        return `Where is ${name}?`;
      }
      if (/^에서만나(?:요|죠|자)$/.test(gate[3])) return `Let's meet at ${name}.`;
      if (/^(?:으)?로가세요$/.test(gate[3])) return `Please go to ${name}.`;
      if (/^까지얼마나걸(?:려요|리나요)$/.test(gate[3])) return `How long does it take to get to ${name}?`;
    }
    if (/^탑승권을?(?:다시발급|재발급)해주세요$/.test(ko)) return "Please reissue my boarding pass.";
    if (/^탑승권을?보여주세요$/.test(ko)) return "Could I see your boarding pass?";
    if (/^탑승권을?잃어버렸어요$/.test(ko)) return "I lost my boarding pass.";
  }
  if (source === "en-US" && target === "ko-KR") {
    const en = text.trim().toLowerCase().replace(/’/g, "'").replace(/\s+/g, " ").replace(/[?.!]+$/, "");
    const gate = /^where(?: is|'s) (?:the )?(?:boarding )?gate (?:number )?([a-z]?\d{1,3}[a-z]?)$/.exec(en);
    if (gate) return `${gate[1].toUpperCase()}번 탑승구가 어디예요?`;
    if (/^where(?: is|'s) (?:the |my )boarding gate$/.test(en)) return "탑승구가 어디예요?";
    if (/^where(?: is|'s) my boarding pass$/.test(en)) return "제 탑승권이 어디에 있나요?";
    if (en === "will the gate change") return "게이트가 바뀔 예정인가요?";
    if (en === "i don't have a reservation" || en === "i do not have a reservation") return "예약이 없어요.";
    if (en === "i have a reservation") return "예약이 있어요.";
  }
}
