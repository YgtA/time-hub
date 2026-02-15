import { TimeHubApp } from "./even/timeHubApp";

function uiLog(msg: string) {
  const el = document.getElementById("log");
  if (el) el.textContent = msg;
  console.log(msg);
}

uiLog("Booting...");
new TimeHubApp(uiLog).start();
