const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const http = require("http");
const { Server } = require("socket.io");
const multer = require("multer");        // ← ADD
const path = require("path");            // ← ADD
const fs = require("fs");                // ← ADD

require("dotenv").config();

const app = express();

/* ---------------- MIDDLEWARE ---------------- */

app.use(express.json());

app.use(cors({ origin: "*" }));

app.use("/uploads", express.static("uploads"));  // ← ADD

/* ---------------- MONGODB ---------------- */

mongoose
  .connect(process.env.MONGO_URI)
  .then(() => { console.log("MongoDB Connected Successfully"); })
  .catch((err) => { console.log("MongoDB Error:", err); });

/* ---------------- USER MODEL ---------------- */

const userSchema = new mongoose.Schema({
  name: String,
  email: String,
  password: String,
  photo: { type: String, default: null },  // ← ADD
});

const User = mongoose.model("User", userSchema);

/* ---------------- MESSAGE MODEL ---------------- */

const messageSchema = new mongoose.Schema({
  sender: String,
  receiver: String,
  message: String,
  createdAt: { type: Date, default: Date.now },
});

const Message = mongoose.model("Message", messageSchema);

/* ---------------- MULTER SETUP ---------------- */  // ← ADD THIS WHOLE BLOCK

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const uploadDir = "uploads/";
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir);
    }
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    cb(null, Date.now() + path.extname(file.originalname));
  },
});

const upload = multer({ storage });

/* ---------------- REGISTER API ---------------- */

app.post("/api/auth/register", async (req, res) => {
  try {
    const { name, email, password } = req.body;
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ message: "User already exists" });
    }
    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = new User({ name, email, password: hashedPassword });
    await newUser.save();
    res.status(201).json({ message: "User registered successfully" });
  } catch (error) {
    console.log(error);
    res.status(500).json({ message: "Server Error" });
  }
});

/* ---------------- LOGIN API ---------------- */

app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email });
    if (!user) {
      return res.status(400).json({ message: "User not found" });
    }
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(400).json({ message: "Invalid password" });
    }
    const token = jwt.sign({ userId: user._id }, process.env.JWT_SECRET, { expiresIn: "1d" });
    res.status(200).json({
      message: "Login successful",
      token,
      user: { id: user._id, name: user.name, email: user.email },
    });
  } catch (error) {
    console.log(error);
    res.status(500).json({ message: "Server Error" });
  }
});

/* ---------------- GET OLD MESSAGES ---------------- */

app.get("/messages/:sender/:receiver", async (req, res) => {
  try {
    const { sender, receiver } = req.params;
    const messages = await Message.find({
      $or: [{ sender, receiver }, { sender: receiver, receiver: sender }],
    }).sort({ createdAt: 1 });
    res.json(messages);
  } catch (error) {
    console.log(error);
    res.status(500).json({ message: "Server Error" });
  }
});

/* ---------------- UPLOAD PROFILE PHOTO ---------------- */  // ← ADD THIS WHOLE BLOCK

app.post("/api/profile/photo", upload.single("photo"), async (req, res) => {
  try {
    const { username } = req.body;
    const photoUrl = `/uploads/${req.file.filename}`;
    await User.findOneAndUpdate({ name: username }, { photo: photoUrl });
    res.json({ photoUrl });
  } catch (error) {
    console.log(error);
    res.status(500).json({ message: "Server Error" });
  }
});

/* ---------------- GET PROFILE PHOTO ---------------- */  // ← ADD THIS WHOLE BLOCK

app.get("/api/profile/:username", async (req, res) => {
  try {
    const user = await User.findOne({ name: req.params.username });
    res.json({ photo: user?.photo || null });
  } catch (error) {
    res.status(500).json({ message: "Server Error" });
  }
});

/* ---------------- HTTP SERVER ---------------- */

const server = http.createServer(app);

/* ---------------- SOCKET.IO ---------------- */

const io = new Server(server, { cors: { origin: "*" } });

const onlineUsers = {};

io.on("connection", (socket) => {
  console.log("User connected:", socket.id);

  socket.on("join", (username) => {
    console.log("JOIN:", username);
    onlineUsers[username] = socket.id;
    console.log("ONLINE USERS:", onlineUsers);
    io.emit("users", Object.keys(onlineUsers));
  });

  socket.on("typing", (username) => {
    socket.broadcast.emit("typing", username);
  });

  socket.on("stopTyping", () => {
    socket.broadcast.emit("stopTyping");
  });

  socket.on("private_message", async (data) => {
    try {
      const { sender, receiver, message } = data;
      await Message.create({ sender, receiver, message });
      const receiverSocket = onlineUsers[receiver];
      if (receiverSocket) {
        io.to(receiverSocket).emit("receive_private", data);
      }
      socket.emit("receive_private", data);
    } catch (error) {
      console.log(error);
    }
  });

  socket.on("disconnect", () => {
    console.log("User disconnected:", socket.id);
    for (let user in onlineUsers) {
      if (onlineUsers[user] === socket.id) {
        delete onlineUsers[user];
        break;
      }
    }
    io.emit("users", Object.keys(onlineUsers));
  });
});

/* ---------------- START SERVER ---------------- */

const PORT = process.env.PORT || 5003;
server.listen(PORT, () => { console.log(`Server running on port ${PORT}`); });

