require("dotenv").config();
const express = require("express");
const bodyParser = require("body-parser");
const cors = require("cors");
const twilio = require("twilio");
const { google } = require("googleapis");
const nodemailer = require("nodemailer");

const app = express();
app.use(cors());
app.use(bodyParser.json());

// Twilio client
const twilioClient = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

// Google Sheets auth
const auth = new google.auth.GoogleAuth({
  credentials: {
    type: "service_account",
    project_id: process.env.GOOGLE_SHEETS_PROJECT_ID,
    private_key: process.env.GOOGLE_SHEETS_PRIVATE_KEY.replace(/\\n/g, "\n"),
    client_email: process.env.GOOGLE_SHEETS_CLIENT_EMAIL,
  },
  scopes: ["https://www.googleapis.com/auth/spreadsheets"],
});
const sheets = google.sheets({ version: "v4", auth });

// Nodemailer (Gmail)
const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
});

// In-memory OTP store (phone -> {otp, expires})
const otpStore = {};

// Helper: read packages from Sheets (Packages sheet with header row A1:D1 => Package Name, Days, Price, Description)
async function readPackagesFromSheet(){
  try{
    const resp = await sheets.spreadsheets.values.get({
      spreadsheetId: process.env.GOOGLE_SHEETS_ID,
      range: "Packages!A2:D100"
    });
    const rows = resp.data.values || [];
    // rows: [ [name, days, price, description], ... ]
    return rows.map(r => ({
      "Package Name": r[0] || "",
      "Days": r[1] || "",
      "Price": r[2] || "",
      "Description": r[3] || ""
    }));
  } catch(err){
    console.error("readPackagesFromSheet error:", err.message || err);
    return null;
  }
}

// Helper: append user booking to Users sheet (Name, Email, Phone, Chosen Package)
async function appendUserToSheet(name, email, phone, chosenPackage){
  try {
    await sheets.spreadsheets.values.append({
      spreadsheetId: process.env.GOOGLE_SHEETS_ID,
      range: "Users!A2:D",
      valueInputOption: "USER_ENTERED",
      resource: { values: [[name, email, phone, chosenPackage]] }
    });
    return true;
  } catch(err){
    console.error("appendUserToSheet error:", err.message || err);
    throw err;
  }
}

// ========== Routes ==========

// Basic chat (small replies)
app.post("/chat", (req, res) => {
  const msg = (req.body.message || "").toLowerCase();
  if(msg.includes("otp")) return res.json({ reply: "Use the menu to verify with OTP."});
  res.json({ reply: "Hello! Use the menu: Featured Packages, Find a Package, My Packages, Contact Agent." });
});

// send-otp
app.post("/send-otp", async (req, res) => {
  const phone = req.body.phone;
  if(!phone) return res.json({ status: "failed", error: "Phone required" });
  try {
    const otp = Math.floor(1000 + Math.random() * 9000);
    // store with 5 minute expiry
    otpStore[phone] = { otp: String(otp), expires: Date.now() + 5*60*1000 };
    // send via Twilio
    const message = await twilioClient.messages.create({
      body: `Your Tripper AI OTP is: ${otp}`,
      from: process.env.TWILIO_PHONE_NUMBER,
      to: phone
    });
    console.log("OTP sent", phone, otp, message.sid);
    // return success (for dev can return otp but we do not)
    res.json({ status: "success" });
  } catch(err){
    console.error("send-otp error:", err.message || err);
    res.json({ status: "failed", error: err.message });
  }
});

// verify-otp
app.post("/verify-otp", (req, res) => {
  const { phone, otp } = req.body;
  if(!phone || !otp) return res.json({ verified: false, message: "Phone & OTP required" });
  const record = otpStore[phone];
  if(!record) return res.json({ verified: false, message: "No OTP found. Please request a new one." });
  if(Date.now() > record.expires) { delete otpStore[phone]; return res.json({ verified:false, message: "OTP expired. Request a new one." }); }
  if(String(otp) === String(record.otp)){
    delete otpStore[phone];
    return res.json({ verified: true, message: "OTP verified successfully!" });
  } else {
    return res.json({ verified: false, message: "Invalid OTP. Try again." });
  }
});

// packages (reads from sheet; fallback to sample)
app.get("/packages", async (req, res) => {
  try {
    const pkgs = await readPackagesFromSheet();
    if(pkgs && pkgs.length) return res.json({ status: "success", data: pkgs });
    // fallback sample packages if sheet empty or read failure
    const samplePackages = [
      {"Package Name":"Kerala Delight","Days":"4 Days 3 Nights","Price":"4000","Description":"Explore Munnar, Alleppey backwaters, and Kovalam beaches."},
      {"Package Name":"Goa Beach Escape","Days":"3 Days 2 Nights","Price":"3500","Description":"Baga & Calangute beaches, water sports included."},
      {"Package Name":"Rajasthan Royal","Days":"5 Days 4 Nights","Price":"7000","Description":"Jaipur, Udaipur and desert safari."},
      {"Package Name":"Himalayan Adventure","Days":"6 Days 5 Nights","Price":"8000","Description":"Manali, Shimla trek & camping."},
      {"Package Name":"Andaman Paradise","Days":"4 Days 3 Nights","Price":"9000","Description":"Scuba diving and island tours."},
      {"Package Name":"Darjeeling Tea Trail","Days":"3 Days 2 Nights","Price":"4500","Description":"Tea gardens and Tiger Hill sunrise."},
      {"Package Name":"Leh-Ladakh Expedition","Days":"7 Days 6 Nights","Price":"12000","Description":"Pangong Lake, Nubra Valley."},
      {"Package Name":"Sikkim Scenic","Days":"5 Days 4 Nights","Price":"6500","Description":"Gangtok & monasteries."},
      {"Package Name":"Mysore Cultural","Days":"2 Days 1 Night","Price":"3000","Description":"Palaces and gardens."},
      {"Package Name":"Rishikesh Yoga","Days":"3 Days 2 Nights","Price":"4000","Description":"Yoga and rafting on Ganga."}
    ];
    return res.json({ status: "success", data: samplePackages });
  } catch(err){
    console.error("packages error:", err);
    res.json({ status: "failed", error: err.message });
  }
});

// save-user (appends to Users sheet and sends confirmation email)
app.post("/save-user", async (req, res) => {
  try {
    const { name, email, phone, chosenPackage } = req.body;
    if(!name || !email || !phone || !chosenPackage) return res.json({ status: "failed", error: "Missing required fields" });

    // append row to Users sheet
    await appendUserToSheet(name, email, phone, chosenPackage);

    // send confirmation email (simple text)
    const text = `Hello ${name},\n\nYour booking for "${chosenPackage}" is confirmed.\nPhone: ${phone}\n\nThank you,\nTripper AI`;
    await transporter.sendMail({ from: process.env.EMAIL_USER, to: email, subject: `Booking Confirmed — ${chosenPackage}`, text });

    res.json({ status: "success", message: "Saved and email sent" });
  } catch(err){
    console.error("save-user error:", err.message || err);
    res.json({ status: "failed", error: err.message });
  }
});

// generate-package (Find a Package) — creates package, appends booking, emails details
app.post("/generate-package", async (req, res) => {
  try {
    const { name, email, phone, location } = req.body;
    if(!name || !email || !phone || !location) return res.json({ status: "failed", error: "Missing fields" });

    const names = ["Explorer","Adventure","Luxury","Heritage","Nature","Escape","Voyage","Retreat","Odyssey","Expedition"];
    const daysArr = ["2 Days 1 Night","3 Days 2 Nights","4 Days 3 Nights","5 Days 4 Nights"];
    const priceArr = [3000,4000,5000,6000,7000];
    const descArr = ["Scenic tour with guided activities.","Includes local sightseeing and local food.","Premium stays included.","Adventure sports included.","Relaxing getaway with local experiences."];

    const pkg = {
      name: `${location} ${names[Math.floor(Math.random()*names.length)]}`,
      days: daysArr[Math.floor(Math.random()*daysArr.length)],
      price: priceArr[Math.floor(Math.random()*priceArr.length)],
      description: descArr[Math.floor(Math.random()*descArr.length)]
    };

    // append booking to Users sheet (store generated package)
    await appendUserToSheet(name, email, phone, pkg.name);

    // send email with package details (simple text)
    const text = `Hello ${name},\n\nHere is your generated package:\n\nPackage: ${pkg.name}\nDays: ${pkg.days}\nPrice: ${pkg.price}\nDescription: ${pkg.description}\n\nThank you,\nTripper AI`;
    await transporter.sendMail({ from: process.env.EMAIL_USER, to: email, subject: `Your Generated Package — ${pkg.name}`, text });

    res.json({ status: "success", package: pkg, message: "Saved & email sent" });
  } catch(err){
    console.error("generate-package error:", err.message || err);
    res.json({ status: "failed", error: err.message });
  }
});

// my-packages (fetch by email)
app.get("/my-packages", async (req, res) => {
  try {
    const email = req.query.email;
    if(!email) return res.json({ status: "failed", error: "Email required" });
    const resp = await sheets.spreadsheets.values.get({ spreadsheetId: process.env.GOOGLE_SHEETS_ID, range: "Users!A2:D" });
    const rows = resp.data.values || [];
    // rows: [ [name,email,phone,chosenPackage], ... ]
    const matches = rows.filter(r => (r[1] || "").toLowerCase() === email.toLowerCase()).map(r => ({
      "Name": r[0] || "",
      "Email": r[1] || "",
      "Phone": r[2] || "",
      "Chosen Package": r[3] || ""
    }));
    res.json({ status: "success", packages: matches });
  } catch(err){
    console.error("my-packages error:", err.message || err);
    res.json({ status: "failed", error: err.message });
  }
});

// send-invoice (simple text invoice)
app.post("/send-invoice", async (req, res) => {
  try {
    const { email, packageName } = req.body;
    if(!email || !packageName) return res.json({ status: "failed", error: "Missing fields" });

    const invoiceNo = "INV" + Date.now();
    const text = `Invoice #${invoiceNo}\n\nPackage: ${packageName}\nAmount: See booking\n\nThank you,\nTripper AI`;
    await transporter.sendMail({ from: process.env.EMAIL_USER, to: email, subject: `Invoice — ${packageName} (${invoiceNo})`, text });

    res.json({ status: "success", message: "Invoice sent" });
  } catch(err){
    console.error("send-invoice error:", err.message || err);
    res.json({ status: "failed", error: err.message });
  }
});

// cancel-booking — appends a cancellation record (note: users sheet schema is fixed; we append a new row with CANCELLED: prefix)
app.post("/cancel-booking", async (req, res) => {
  try {
    const { email, packageName } = req.body;
    if(!email || !packageName) return res.json({ status: "failed", error: "Missing fields" });

    const cancelledLabel = `CANCELLED: ${packageName}`;
    await appendUserToSheet("CANCELLED", email, "", cancelledLabel);

    // send cancellation email
    const text = `Your booking for "${packageName}" has been cancelled as requested.\n\nThank you,\nTripper AI`;
    await transporter.sendMail({ from: process.env.EMAIL_USER, to: email, subject: `Booking Cancelled — ${packageName}`, text });

    res.json({ status: "success", message: "Cancelled and email sent" });
  } catch(err){
    console.error("cancel-booking error:", err.message || err);
    res.json({ status: "failed", error: err.message });
  }
});

// Start server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
