// script.js — Tripper AI frontend (clean + fixed)
const API_BASE = "http://localhost:3000";

const chatbox = document.getElementById("chatbox");
const input = document.getElementById("userInput");
const sendBtn = document.getElementById("sendBtn");

// states
let waitingFor = "";
let userPhone = "";
let userEmail = "";
let userName = "";
let selectedPackage = null;

// helpers
function addMessage(type, html){
  const d = document.createElement("div");
  d.className = "msg " + (type === "user" ? "user" : "bot");
  d.innerHTML = html;
  chatbox.appendChild(d);
  chatbox.scrollTop = chatbox.scrollHeight;
}

function showMainMenu(){
  addMessage("bot", `
    <div>
      <button class="ui-btn" onclick="listFeatured()">Featured Packages</button>
      <button class="ui-btn" onclick="startFind()">Find a Package</button>
      <button class="ui-btn" onclick="startMyPackages()">My Packages</button>
      <button class="ui-btn" onclick="contactAgent()">Contact Agent</button>
    </div>
  `);
}

// initialization
window.addEventListener("load", () => {
  addMessage("bot","<strong>Welcome to Tripper AI</strong><div class='meta'>Fast bookings, OTP verification & email invoices.</div>");
  requestPhone();
});

sendBtn.addEventListener("click", handleSend);
input.addEventListener("keydown", (e) => { if(e.key === "Enter") handleSend(); });

// core input handler
function handleSend(){
  const txt = input.value.trim();
  if(!txt) return;
  addMessage("user", txt);
  input.value = "";

  // OTP FLOW
  if(waitingFor === "phone"){ userPhone = txt; return doSendOTP(userPhone); }
  if(waitingFor === "otp"){ return doVerifyOTP(txt); }

  // BOOKING FLOW
  if(waitingFor === "save_email"){
    userEmail = txt;
    addMessage("bot","Enter your full name:");
    waitingFor = "save_name";
    return;
  }
  if(waitingFor === "save_name"){
    userName = txt;
    return finalizeBooking();
  }

  // FIND PACKAGE FLOW
  if(waitingFor === "find_name"){
    userName = txt;
    addMessage("bot","Enter your email:");
    waitingFor = "find_email";
    return;
  }
  if(waitingFor === "find_email"){
    userEmail = txt;
    addMessage("bot","Enter your phone:");
    waitingFor = "find_phone";
    return;
  }
  if(waitingFor === "find_phone"){
    userPhone = txt;
    addMessage("bot","Enter desired location:");
    waitingFor = "find_location";
    return;
  }
  if(waitingFor === "find_location"){
    return doGenerate(txt);
  }

  // MY PACKAGES FLOW
  if(waitingFor === "my_email"){
    return fetchMyPackages(txt);
  }

  // fallback chat
  fetch(API_BASE + "/chat", {
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body: JSON.stringify({ message: txt })
  })
    .then(r=>r.json())
    .then(j=> addMessage("bot", j.reply || "Use menu."))
    .catch(()=> addMessage("bot","Chat error."));
}

// ========== OTP ==========
function requestPhone(){
  addMessage("bot","Enter phone number (+91XXXXXXXXXX) to receive OTP:");
  waitingFor = "phone";
}

async function doSendOTP(phone){
  addMessage("bot","Sending OTP...");
  waitingFor = "";
  try{
    const r = await fetch(API_BASE + "/send-otp", {
      method:"POST",
      headers: { "Content-Type":"application/json" },
      body: JSON.stringify({ phone })
    });
    const j = await r.json();
    if(j.status === "success"){
      addMessage("bot","OTP sent. Enter OTP:");
      waitingFor = "otp";
    } else {
      addMessage("bot", "OTP send failed. <button class='secondary' onclick='requestPhone()'>Retry</button>");
    }
  }catch(e){
    addMessage("bot","Network error. <button class='secondary' onclick='requestPhone()'>Retry</button>");
  }
}

async function doVerifyOTP(code){
  addMessage("bot","Verifying...");
  try{
    const r = await fetch(API_BASE + "/verify-otp", {
      method:"POST",
      headers: { "Content-Type":"application/json" },
      body: JSON.stringify({ phone: userPhone, otp: code })
    });
    const j = await r.json();
    addMessage("bot", j.message);
    if(j.verified) showMainMenu();
    else addMessage("bot","<button class='secondary' onclick='requestPhone()'>Restart</button>");
  }catch(e){
    addMessage("bot","Verification error.");
  }
}

// ========== FEATURED PACKAGES ==========
async function listFeatured(){
  addMessage("bot","Loading packages...");
  try{
    const r = await fetch(API_BASE + "/packages");
    const j = await r.json();
    if(j.status !== "success") return addMessage("bot","Packages unavailable.");
    let html = "<div>";
    j.data.forEach(p=>{
      html += `<button class="ui-btn" onclick="showDetails('${encodeURIComponent(p['Package Name'])}')">${p['Package Name']}</button><br/>`;
    });
    html += "</div>";
    addMessage("bot", html);
  }catch(e){
    addMessage("bot","Could not load packages.");
  }
}

async function showDetails(enc){
  const name = decodeURIComponent(enc);
  const r = await fetch(API_BASE + "/packages");
  const j = await r.json();
  const pkg = (j.data || []).find(x=>x["Package Name"] === name);
  if(!pkg) return addMessage("bot","Not found.");
  selectedPackage = pkg;

  addMessage("bot", `
    <strong>${pkg["Package Name"]}</strong><br>
    Days: ${pkg["Days"]}<br>
    Price: ${pkg["Price"]}<br>
    ${pkg["Description"]}
    <div style="margin-top:10px;">
      <button class="ui-btn" onclick="startBooking()">Book</button>
      <button class="secondary" onclick="listFeatured()">Back</button>
    </div>
  `);
}

function startBooking(){
  if(!selectedPackage) return addMessage("bot","Select a package first.");
  addMessage("bot","Enter your email:");
  waitingFor = "save_email";
}

// ========== FINALIZE BOOKING ==========
async function finalizeBooking(){
  if(!selectedPackage || !userEmail || !userName){
    addMessage("bot","Missing details.");
    return;
  }

  addMessage("bot","Saving booking...");

  try{
    const body = {
      name: userName,
      email: userEmail,
      phone: userPhone,
      chosenPackage: selectedPackage["Package Name"]
    };

    const r = await fetch(API_BASE + "/save-user", {
      method:"POST",
      headers:{ "Content-Type":"application/json" },
      body: JSON.stringify(body)
    });

    const j = await r.json();
    if(j.status === "success"){
      addMessage("bot","✔ Booking saved & Email sent!");
      userName = "";
      userEmail = "";
      selectedPackage = null;
      showMainMenu();
    } else {
      addMessage("bot","Booking failed.");
    }
  }catch(e){
    addMessage("bot","Error saving booking.");
  }
}

// ========== FIND PACKAGE ==========
function startFind(){
  addMessage("bot","Enter your name:");
  waitingFor = "find_name";
}

async function doGenerate(location){
  addMessage("bot","Generating package...");
  try{
    const payload = {
      name: userName, email: userEmail, phone: userPhone, location
    };
    const r = await fetch(API_BASE + "/generate-package", {
      method:"POST",
      headers:{ "Content-Type":"application/json" },
      body: JSON.stringify(payload)
    });
    const j = await r.json();
    if(j.status === "success"){
      const p = j.package;
      addMessage("bot", `
        <strong>${p.name}</strong><br>
        Days: ${p.days}<br>
        Price: ${p.price}<br>
        ${p.description}
      `);
      showMainMenu();
    } else addMessage("bot","Failed to generate.");
  }catch(e){
    addMessage("bot","Error generating.");
  }
}

// ========== MY PACKAGES ==========
function startMyPackages(){
  addMessage("bot","Enter the email used during booking:");
  waitingFor = "my_email";
}

async function fetchMyPackages(email){
  addMessage("bot","Fetching bookings...");
  try{
    const r = await fetch(API_BASE + "/my-packages?email=" + encodeURIComponent(email));
    const j = await r.json();

    if(j.status === "success" && j.packages.length){
      j.packages.forEach(p=>{
        addMessage("bot", `
          <strong>${p["Chosen Package"]}</strong><br>
          <button class="ui-btn" onclick="bookAgain('${encodeURIComponent(p["Chosen Package"])}','${encodeURIComponent(email)}')">Invoice</button>
          <button class="secondary" onclick="cancelBooking('${encodeURIComponent(p["Chosen Package"])}','${encodeURIComponent(email)}')">Cancel</button>
        `);
      });
    } else addMessage("bot","No bookings found.");

    showMainMenu();
  }catch(e){
    addMessage("bot","Error fetching.");
  }
}

async function bookAgain(pkg, email){
  const p = decodeURIComponent(pkg);
  const em = decodeURIComponent(email);
  addMessage("bot","Sending invoice...");
  try{
    const r = await fetch(API_BASE + "/send-invoice",{
      method:"POST",
      headers:{ "Content-Type":"application/json" },
      body: JSON.stringify({ email: em, packageName: p })
    });
    const j = await r.json();
    if(j.status === "success") addMessage("bot","Invoice sent.");
    else addMessage("bot","Failed to send invoice.");

    showMainMenu();
  }catch(e){
    addMessage("bot","Invoice error.");
  }
}

async function cancelBooking(pkg, email){
  const p = decodeURIComponent(pkg);
  const em = decodeURIComponent(email);

  addMessage("bot","Cancelling...");
  try{
    const r = await fetch(API_BASE + "/cancel-booking",{
      method:"POST",
      headers:{ "Content-Type":"application/json" },
      body: JSON.stringify({ email: em, packageName: p })
    });
    const j = await r.json();
    if(j.status === "success") addMessage("bot","Booking cancelled.");
    else addMessage("bot","Cancel failed.");

    showMainMenu();
  }catch(e){
    addMessage("bot","Cancel error.");
  }
}

// ========== CONTACT ==========
function contactAgent(){
  addMessage("bot","Support: support@tripperai.com<br>Phone: +91-1234567890");
  showMainMenu();
}
