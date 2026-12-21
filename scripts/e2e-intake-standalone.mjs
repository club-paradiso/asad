/**
 * Tests the real standalone kiosk from file://, with NO HTTP server or network.
 * The main and mirrored visitor windows must share one in-memory flow.
 */
import "./check-intake-exceptions.mjs";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, webkit } from "playwright";
import { parse } from "acorn";
import { chromiumLaunchOptions } from "./browser.mjs";

const path=resolve("apps/visitor-intake/index.html");
const html=readFileSync(path,"utf8");
const sourceCode=Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi),m=>m[1]);
if(sourceCode.length!==2)throw Error("Offline single-file HTML must contain exactly two inline scripts");
for(const s of sourceCode)parse(s,{ecmaVersion:5});
if(!html.includes("window.ASAD_OFFLINE_DATA="))throw Error("Translation catalog must be embedded");
if(/<title>[^<]*ASAD|id="logo"|alt="ASAD"|data:image\/png;base64,/.test(html))throw Error("Standalone guide must remain unbranded");
if(/<script[^>]+src=|<link[^>]+rel=["']stylesheet|<img[^>]+src=["']https?:/i.test(html))throw Error("External dependency in offline HTML");
if(/fetch\s*\(|XMLHttpRequest\s*\(|WebSocket\s*\(/.test(sourceCode[1]))throw Error("Offline version must not access network");

for(const [name,engine] of (process.env.SKIP_WEBKIT?[["chromium",chromium]]:[["chromium",chromium],["webkit",webkit]])){
  const browser=await engine.launch(name==="chromium"?chromiumLaunchOptions():{});
  const context=await browser.newContext({viewport:{width:1200,height:950}});
  const staff=await context.newPage();
  const errors=[],network=[];
  context.on("request",r=>{if(/^https?:/.test(r.url()))network.push(r.url());});
  context.on("page",page=>page.on("pageerror",err=>errors.push(err.message)));
  try{
    await staff.goto(pathToFileURL(path).toString());
    await staff.getByRole("heading",{name:"언어를 선택하세요"}).waitFor();
    if(/ASAD/i.test(await staff.title()) || /ASAD/i.test(await staff.locator(".site-head").innerText()) || await staff.locator(".site-head img").count())throw Error("Staff view must not display ASAD branding");
    const settings=staff.getByRole("button",{name:"설정",exact:true});
    const panel=staff.locator("#staff-settings-panel");
    const openSettings=async()=>{
      if(!await panel.isVisible())await settings.click();
      await panel.waitFor({state:"visible"});
    };
    const resetStaff=async()=>{
      await openSettings();
      await staff.locator("#reset-all").click();
      await panel.waitFor({state:"hidden"});
      await staff.getByRole("heading",{name:"언어를 선택하세요"}).waitFor();
    };
    if(await panel.isVisible() || await staff.locator("#open-display").isVisible() || await staff.locator("#reset-all").isVisible() || await staff.locator("#staff-fullscreen-status").isVisible())throw Error("Staff options must be hidden by default");
    if(!await settings.isVisible() || !await staff.locator("#fullscreen .fullscreen-glyph").isVisible())throw Error("Settings and fullscreen icon unavailable");
    await openSettings();
    await staff.keyboard.press("Escape");
    await panel.waitFor({state:"hidden"});
    if(await settings.getAttribute("aria-expanded")!=="false")throw Error("Settings ARIA state did not reset");
    await openSettings();
    await staff.getByRole("heading",{name:"언어를 선택하세요"}).click();
    await panel.waitFor({state:"hidden"});
    await staff.setViewportSize({width:390,height:844});
    if(!await settings.isVisible() || !await staff.locator("#fullscreen").isVisible())throw Error("Mobile header controls unavailable");
    const fits=await staff.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth);
    if(!fits)throw Error("Mobile header causes horizontal overflow");
    await openSettings();
    if(!await staff.locator("#temporary-settings").isVisible())throw Error("Mobile settings unavailable");
    await settings.click();
    await panel.waitFor({state:"hidden"});
    await staff.setViewportSize({width:1200,height:950});
    // Fullscreen is requested only from a user gesture in the actual target window.
    // Stub the browser API so both Chromium and WebKit exercise deterministic enter/exit UI.
    await staff.evaluate(() => {
      const root=document.documentElement;
      root.requestFullscreen=() => {
        Object.defineProperty(document,"fullscreenElement",{configurable:true,value:root});
        document.dispatchEvent(new Event("fullscreenchange"));
        return Promise.resolve();
      };
      document.exitFullscreen=() => {
        Object.defineProperty(document,"fullscreenElement",{configurable:true,value:null});
        document.dispatchEvent(new Event("fullscreenchange"));
        return Promise.resolve();
      };
    });
    await staff.getByRole("button",{name:"직원 화면 전체화면"}).click();
    await staff.getByRole("button",{name:"전체화면 종료"}).waitFor();
    await staff.getByRole("button",{name:"전체화면 종료"}).click();
    await staff.getByRole("button",{name:"직원 화면 전체화면"}).waitFor();
    // iPhone Safari rejects native fullscreen; keep the flow local and offer a reversible compact view.
    await staff.evaluate(() => {
      Object.defineProperty(navigator,"userAgent",{configurable:true,value:"Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 Version/27.0 Mobile/15E148 Safari/604.1"});
      document.documentElement.requestFullscreen=()=>Promise.reject(new Error("Fullscreen unavailable"));
    });
    await staff.getByRole("button",{name:"직원 화면 전체화면"}).click();
    await staff.getByRole("button",{name:"간편 화면 종료"}).waitFor();
    if(!await staff.locator("body.compact-view").count() || await staff.locator(".site-title").isVisible())throw Error("Compact view must hide the title after fullscreen rejection");
    const help=await staff.locator("#staff-fullscreen-status").innerText();
    if(!help.includes("도구 막대 가리기") || !help.includes("인터넷 연결은 필요하지 않습니다") || /iPad Safari|온라인 키오스크/.test(help))throw Error("Incorrect iPhone offline fullscreen help");
    await openSettings();
    if(!await staff.getByRole("button",{name:"보조 모니터 열기"}).isVisible())throw Error("Staff tools must remain available in compact view");
    await settings.click();
    await staff.getByRole("button",{name:"간편 화면 종료"}).click();
    if(await staff.locator("body.compact-view").count() || !await staff.locator(".site-title").isVisible())throw Error("Compact view exit must restore normal layout");
    await staff.evaluate(()=>{delete navigator.userAgent;});
    if(await staff.locator(".langGrid .tile").count()!==15)throw Error("Must show 15 languages on one page");

    for(const title of ["Filipino","සිංහල","ភាសាខ្មែរ","မြန်မာဘာသာ"])
      if(await staff.getByRole("button",{name:title,exact:true}).count()!==1)throw Error("Offline language missing: "+title);
    await staff.getByRole("button",{name:"English"}).click();
    await staff.locator("[data-booking-route=yes]").click();
    if(await staff.locator(".grid .tile").count()!==10)throw Error("First service page must have 10 services");
    await staff.getByRole("button",{name:/Extend my period of stay/}).click();
    await staff.getByRole("heading",{name:"Have you booked a visit on HiKorea?"}).waitFor();
    if(!await staff.locator(".booking-summary").getByText("Booked for today",{exact:true}).count())throw Error("Booking status missing from review");
    await staff.getByRole("button",{name:/직원에게 보여주기/}).click();
    await staff.getByRole("heading",{name:"Please show this screen to staff"}).waitFor();
    await staff.getByRole("button",{name:"BACK TO START"}).click();

    await openSettings();
    const nextPage=context.waitForEvent("page");
    await staff.getByRole("button",{name:"보조 모니터 열기"}).click();
    let visitor=await nextPage;
    await panel.waitFor({state:"hidden"});
    if(await visitor.locator("#staff-settings-toggle, #staff-settings-panel").count())throw Error("Visitor must not expose staff settings");
    await visitor.locator("#display-app").getByRole("heading",{name:"언어를 선택하세요"}).waitFor();
    if(/ASAD/i.test(await visitor.title()) || /ASAD/i.test(await visitor.locator(".site-head").innerText()) || await visitor.locator(".site-head img").count())throw Error("Visitor view must not display ASAD branding");
    if(await visitor.getByRole("button",{name:"전체화면",exact:true}).count()!==1)
      throw Error("Visitor popup has no independent fullscreen action");
    await visitor.evaluate(() => {
      const root=document.documentElement;
      root.requestFullscreen=() => {
        Object.defineProperty(document,"fullscreenElement",{configurable:true,value:root});
        document.dispatchEvent(new Event("fullscreenchange"));
        return Promise.resolve();
      };
      document.exitFullscreen=() => {
        Object.defineProperty(document,"fullscreenElement",{configurable:true,value:null});
        document.dispatchEvent(new Event("fullscreenchange"));
        return Promise.resolve();
      };
    });
    await visitor.getByRole("button",{name:"전체화면",exact:true}).click();
    await visitor.getByRole("button",{name:"전체화면 종료"}).waitFor();
    if(await staff.getByRole("button",{name:"직원 화면 전체화면"}).count()!==1)
      throw Error("Visitor fullscreen must not change staff window");
    await visitor.getByRole("button",{name:"전체화면 종료"}).click();
    await visitor.getByRole("button",{name:"전체화면",exact:true}).waitFor();
    // Native API absent in the visitor window; compact fallback must stay independent.
    await visitor.evaluate(()=>{
      document.documentElement.requestFullscreen=undefined;
      document.documentElement.webkitRequestFullscreen=undefined;
    });
    await visitor.getByRole("button",{name:"전체화면",exact:true}).click();
    await visitor.getByRole("button",{name:"간편 화면 종료"}).waitFor();
    if(!await visitor.locator("body.compact-view").count() || await staff.locator("body.compact-view").count())throw Error("Compact view must affect only the target window");
    await visitor.getByRole("button",{name:"간편 화면 종료"}).click();
    if(await visitor.locator("body.compact-view").count())throw Error("Visitor compact view must exit");
    if(await visitor.locator("#display-app .langGrid .tile").count()!==15)throw Error("Visitor window did not mirror language list");

    await visitor.getByRole("button",{name:"English"}).click();
    await visitor.locator("[data-booking-route=no]").click();
    await visitor.locator("[data-checklist-services]").click();
    await staff.getByRole("heading",{name:"How can we help you today?"}).waitFor();
    await staff.getByRole("button",{name:/More services/}).click();
    await visitor.getByRole("button",{name:/Report a change of phone number/}).click();
    await staff.getByRole("heading",{name:"Report a change of phone number"}).waitFor();
    if(!await staff.locator(".booking-summary").getByText("Not booked",{exact:true}).count())throw Error("Visitor booking selection not mirrored to staff");
    await staff.getByRole("button",{name:/예외 사유 확인하기/}).click();
    await visitor.locator("[data-exception=none]").click();
    await visitor.getByRole("heading",{name:"Please show this screen to staff"}).waitFor();
    await visitor.getByText(/No phone number change is submitted here/).waitFor();
    await staff.waitForTimeout(2200);
    await visitor.close();
    // Programmatic click: no pointerdown, so the countdown is not extended by the staff tap itself.
    // The opener can still see the old window as open for a moment after close(); retry until a new page opens.
    let again=null;
    for(let attempt=0;attempt<10&&!again;attempt++){
      const reopened=context.waitForEvent("page",{timeout:1500}).catch(()=>null);
      await staff.evaluate(()=>document.getElementById("open-display").click());
      again=await reopened;
    }
    if(!again)throw Error("Visitor window did not reopen");
    const shown=Number((await again.locator("#display-count").innerText()).match(/\d+/)[0]);
    const staffLeft=Number((await staff.locator("#staff-count").innerText()).match(/\d+/)[0]);
    if(shown>=30 || Math.abs(shown-staffLeft)>1)throw Error("Reopened visitor window must show the remaining countdown, got "+shown+" vs "+staffLeft);
    await again.close();
    const restored=context.waitForEvent("page");
    await openSettings();
    await staff.getByRole("button",{name:"보조 모니터 열기"}).click();
    visitor=await restored;
    await staff.getByText("안내 전용입니다. 실제 신고, 예약 확인 및 번호표 발급은 이루어지지 않았습니다.").waitFor();

    await visitor.getByRole("button",{name:"BACK TO START"}).click();
    await visitor.getByRole("button",{name:"English"}).click();
    await visitor.locator("[data-booking-route=other]").click();
    await visitor.getByRole("button",{name:/Extend my period of stay/}).click();
    await visitor.locator("[data-change-booking]").click();
    await visitor.locator("[data-booking-route=other]").click();
    await visitor.getByRole("button",{name:/Extend my period of stay/}).click();
    const tap=async (page,digits)=>{
      for(const digit of digits)await page.locator(".keypad").getByRole("button",{name:digit,exact:true}).click();
    };
    await tap(visitor,"20280431");
    const show=staff.getByRole("button",{name:/예외 사유 확인하기/});
    await show.click();
    await visitor.getByText("Enter a valid booking date using eight digits.").waitFor();
    await staff.getByRole("button",{name:"Clear",exact:true}).click();
    await tap(staff,"20280430");
    if(await visitor.locator("#reservation-date").inputValue()!=="2028-04-30")throw Error("Date was not mirrored to the visitor");
    await visitor.locator("#reservation-number").click();
    await tap(visitor,"109");
    await show.click();
    await staff.getByText("Enter a booking number from 1 to 108.").waitFor();
    await visitor.getByRole("button",{name:"Delete last digit"}).click();
    await tap(visitor,"8");
    await show.click();
    await visitor.locator("[data-exception=today]").click();
    await staff.getByText("예약 날짜 2028-04-30").waitFor();
    await visitor.getByText("Booking number 108",{exact:true}).waitFor();

    // All language variants can complete the exception flow, with no network.
    for(let i=0;i<15;i++){
      await resetStaff();
      await visitor.locator(".langGrid .tile").nth(i).click();
      await visitor.locator("[data-booking-route=no]").click();
      if(await visitor.locator(".checklist-group").count()!==3 || await visitor.locator("[data-exception]").count()!==11 || await visitor.locator("[data-personal-item]").count()!==5)throw Error("Checklist incomplete in locale "+i);
      if(await visitor.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth))throw Error("Checklist horizontal overflow");
      await visitor.locator("[data-exception=today]").click();
      await staff.locator(".exception-result").getByText("예약 예외 가능 · 직원 확인",{exact:true}).first().waitFor();
    }
    // All eight work reasons produce a staff-facing summary without a redundant service choice.
    const startChecklist=async()=>{
      await resetStaff();
      await visitor.getByRole("button",{name:"한국어",exact:true}).click();
      await visitor.locator("[data-booking-route=no]").click();
    };
    await visitor.setViewportSize({width:390,height:844});
    for(const reason of ["deferred","today","passport","address","employment","reissue","permitLate","reportLate","personal","temporary","none","unsure"]){
      await startChecklist();
      if(await visitor.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth))throw Error("Mobile checklist overflow");
      if(reason==="personal")await visitor.locator("[data-personal-item=\"4\"]").click();
      else await visitor.locator("[data-exception="+reason+"]").click();
      await staff.locator(".exception-result").waitFor();
      const box=reason==="personal"?"2":reason==="temporary"?"3":reason==="none"||reason==="unsure"?"":"1";
      if(box && !await staff.locator(".exception-result .result-category-"+box).count())throw Error("Result must name paper checklist box "+box+" for "+reason);
      if(reason==="personal" && await visitor.locator(".exception-result").getByText("만 70세 이상").count())throw Error("Tapped personal item must not be shown in the result");
      if(await visitor.locator(".panel.highlight h2").count()!==1)throw Error("Checklist must not invent a service");
      if(reason==="personal"){
        await staff.locator(".exception-result.needs-review").getByText("증빙서류를 직원에게 보여주세요.").waitFor();
      }
      if(["none","unsure","temporary"].includes(reason))await staff.locator(".exception-result.needs-review").waitFor();
      if(reason==="today"){
        await visitor.locator(".actions .btn").last().click();
        await visitor.locator("[data-exception=today]").waitFor();
      }
    }
    await visitor.setViewportSize({width:1200,height:950});
    const start=async (index)=>{
      await resetStaff();
      await visitor.getByRole("button",{name:"한국어",exact:true}).click();
      await visitor.locator("[data-booking-route=no]").click();
      await visitor.locator("[data-checklist-services]").click();
      if(index>=10){await visitor.locator(".actions .primary").click();index-=10;}
      await visitor.locator(".grid .tile").nth(index).click();
      await visitor.locator(".actions .primary").click();
    };
    for(const index of [1,5]){
      await start(index);
      await staff.locator(".exception-result").getByText("예약 예외 가능 · 직원 확인").waitFor();
    }
    for(const [index,reason] of [[0,"deferred"],[2,"passport"],[7,"employment"],[3,"permitLate"],[3,"reportLate"],[19,"none"],[19,"unsure"]]){
      await start(index);
      await visitor.locator("[data-exception="+reason+"]").click();
      await staff.locator(".exception-result").waitFor();
    }
    await start(0);
    await visitor.locator("[data-exception=personal]").click();
    if(await visitor.locator(".exception-list li").count()!==5)throw Error("Personal checklist incomplete");
    await visitor.locator(".actions .primary").click();
    await staff.locator(".exception-result").getByText("증빙서류를 직원에게 보여주세요.").waitFor();
    if(await visitor.locator(".exception-result").getByText("중증 장애",{exact:true}).count())throw Error("Individual sensitive reason must not be shown in result");
    await start(4);
    await visitor.locator("[data-exception=temporary]").click();
    await staff.locator(".exception-result").getByText("한시적 예외 적용 여부 확인").waitFor();
    if(await visitor.locator("#temporary-settings").count())throw Error("Staff configuration exposed to visitor");
    await openSettings();
    await staff.locator("#temporary-settings").click();
    const tomorrow=new Date(Date.now()+33*60*60*1000).toISOString().slice(0,10);
    await staff.locator("#temporary-until").fill(tomorrow);
    await staff.locator("#temporary-apply").click();
    await staff.locator(".exception-result").getByText("한시적 예외 기간 설정 중 · 직원 확인").waitFor();
    await staff.locator("#temporary-disable").click();
    await staff.locator(".exception-result").getByText("한시적 예외 적용 여부 확인").waitFor();
    await staff.locator("#temporary-settings").click();

    // A new session resets BOTH displays without sending a network request.
    await resetStaff();
    await visitor.getByRole("heading",{name:"언어를 선택하세요"}).waitFor();
    // Easy kiosk mode (iPad): staff tools hidden, header help/home, double-tap guard, idle warning.
    const kiosk=await context.newPage();
    await kiosk.clock.install();
    await kiosk.goto(pathToFileURL(path).toString()+"?kiosk=1");
    await kiosk.getByRole("heading",{name:"언어를 선택하세요"}).waitFor();
    if(await kiosk.locator("#staff-settings-toggle").isVisible() || await kiosk.locator("#fullscreen").isVisible())throw Error("Kiosk mode must hide the staff settings and fullscreen icons");
    if(!await kiosk.locator("#help-btn").isVisible())throw Error("Kiosk mode must show the help button");
    if(await kiosk.locator(".langGrid .tile").count()!==15)throw Error("Kiosk language list incomplete");
    await kiosk.getByRole("button",{name:"Tiếng Việt",exact:true}).click();
    await kiosk.locator("[data-booking-route=no]").click({force:true});
    if(await kiosk.locator("[data-exception]").count())throw Error("Double tap must not choose booking status on the next screen");
    await kiosk.clock.runFor(600);
    await kiosk.setViewportSize({width:820,height:600});
    await kiosk.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
    const headTop=await kiosk.locator(".site-head").evaluate(n=>n.getBoundingClientRect().top);
    if(Math.abs(headTop)>1 || !await kiosk.locator("#help-btn").isVisible())throw Error("Kiosk header must stay on screen while scrolling");
    await kiosk.locator("#help-btn").click();
    await kiosk.getByRole("heading",{name:"Nhân viên sẽ giúp bạn"}).waitFor();
    await kiosk.getByText("사용 언어: 베트남어 (Tiếng Việt)").waitFor();
    await kiosk.clock.runFor(600);
    await kiosk.locator("#app .actions .primary").click();
    await kiosk.locator("[data-booking-route=no]").waitFor();
    await kiosk.clock.runFor(600);
    await kiosk.locator("[data-booking-route=no]").click();
    await kiosk.locator("[data-exception=deferred]").waitFor();
    await kiosk.clock.runFor(101000);
    await kiosk.locator("#idle-warn").getByText("Bạn vẫn đang sử dụng chứ?").waitFor();
    await kiosk.locator("#idle-warn button").click();
    if(await kiosk.locator("#idle-warn").count() || await kiosk.locator("[data-exception]").count()!==11)throw Error("Continue must keep the visitor's progress");
    await kiosk.clock.runFor(125000);
    await kiosk.getByRole("heading",{name:"언어를 선택하세요"}).waitFor();
    await kiosk.close();
    if(network.length)throw Error("Unexpected network requests: "+network.join(", "));
    if(errors.length)throw Error("Browser errors: "+errors.join(" / "));
    console.log("PASS "+name+": fully offline file://, 15 languages, popup sync, other-date keypad, reset");
  } finally {
    await context.close();
    await browser.close();
  }
}
