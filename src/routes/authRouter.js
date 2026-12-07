const express = require("express");
const jwt = require("jsonwebtoken");
const config = require("../config.js");
const { asyncHandler } = require("../endpointHelper.js");
const { DB, Role } = require("../database/database.js");
const metrics = require("../metrics.js");

const authRouter = express.Router();

authRouter.docs = [
  {
    method: "POST",
    path: "/api/auth",
    description: "Register a new user",
    example: `curl -X POST localhost:3000/api/auth -d '{"name":"pizza diner", "email":"d@jwt.com", "password":"diner"}' -H 'Content-Type: application/json'`,
    response: {
      user: {
        id: 2,
        name: "pizza diner",
        email: "d@jwt.com",
        roles: [{ role: "diner" }],
      },
      token: "tttttt",
    },
  },
  {
    method: "PUT",
    path: "/api/auth",
    description: "Login existing user",
    example: `curl -X PUT localhost:3000/api/auth -d '{"email":"a@jwt.com", "password":"admin"}' -H 'Content-Type: application/json'`,
    response: {
      user: {
        id: 1,
        name: "常用名字",
        email: "a@jwt.com",
        roles: [{ role: "admin" }],
      },
      token: "tttttt",
    },
  },
  {
    method: "DELETE",
    path: "/api/auth",
    requiresAuth: true,
    description: "Logout a user",
    example: `curl -X DELETE localhost:3000/api/auth -H 'Authorization: Bearer tttttt'`,
    response: { message: "logout successful" },
  },
];

async function setAuthUser(req, res, next) {
  const token = readAuthToken(req);
  if (token) {
    try {
      if (await DB.isLoggedIn(token)) {
        // Check the database to make sure the token is valid.
        req.user = jwt.verify(token, config.jwtSecret);
        req.user.isRole = (role) =>
          !!req.user.roles.find((r) => r.role === role);
        metrics.userActive(req.user.id);
      }
    } catch {
      req.user = null;
    }
  }
  next();
}

// Authenticate token
authRouter.authenticateToken = (req, res, next) => {
  if (!req.user) {
    return res.status(401).send({ message: "unauthorized" });
  }
  next();
};

// Password policy: at least 8 characters, containing a letter and a number.
function passwordProblem(password) {
  if (typeof password !== "string" || password.length < 8) {
    return "password must be at least 8 characters";
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return "password must contain at least one letter and one number";
  }
  return null;
}

// Login lockout: too many failed attempts for an email or from an IP blocks
// further attempts from that source until the window expires.
const MAX_FAILED_LOGINS_PER_EMAIL = 5;
const MAX_FAILED_LOGINS_PER_IP = 20;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
const failedLogins = new Map();

function lockoutKeys(req, email) {
  return [`email:${String(email).toLowerCase()}`, `ip:${req.ip}`];
}

function isLockedOut(keys) {
  const now = Date.now();
  return keys.some((key) => {
    const entry = failedLogins.get(key);
    if (!entry) return false;
    if (now - entry.first > LOCKOUT_WINDOW_MS) {
      failedLogins.delete(key);
      return false;
    }
    const max = key.startsWith("ip:")
      ? MAX_FAILED_LOGINS_PER_IP
      : MAX_FAILED_LOGINS_PER_EMAIL;
    return entry.count >= max;
  });
}

function recordFailedLogin(keys) {
  const now = Date.now();
  for (const key of keys) {
    const entry = failedLogins.get(key);
    if (!entry || now - entry.first > LOCKOUT_WINDOW_MS) {
      failedLogins.set(key, { count: 1, first: now });
    } else {
      entry.count++;
    }
  }
}

// register
authRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const { name, email, password } = req.body;
    if (!name || !email || !password) {
      return res
        .status(400)
        .json({ message: "name, email, and password are required" });
    }
    const problem = passwordProblem(password);
    if (problem) {
      return res.status(400).json({ message: problem });
    }
    const user = await DB.addUser({
      name,
      email,
      password,
      roles: [{ role: Role.Diner }],
    });
    const auth = await setAuth(user);
    res.json({ user: user, token: auth });
  }),
);

// login
authRouter.put(
  "/",
  asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    const keys = lockoutKeys(req, email);
    if (isLockedOut(keys)) {
      metrics.authAttempt(false);
      return res
        .status(429)
        .json({ message: "too many failed login attempts, try again later" });
    }
    let user;
    try {
      user = await DB.getUser(email, password);
    } catch (err) {
      metrics.authAttempt(false);
      recordFailedLogin(keys);
      throw err;
    }
    failedLogins.delete(keys[0]);
    metrics.authAttempt(true);
    const auth = await setAuth(user);
    res.json({ user: user, token: auth });
  }),
);

// logout
authRouter.delete(
  "/",
  authRouter.authenticateToken,
  asyncHandler(async (req, res) => {
    await clearAuth(req);
    metrics.userLoggedOut(req.user.id);
    res.json({ message: "logout successful" });
  }),
);

async function setAuth(user) {
  const token = jwt.sign(user, config.jwtSecret);
  await DB.loginUser(user.id, token);
  metrics.userActive(user.id);
  return token;
}

async function clearAuth(req) {
  const token = readAuthToken(req);
  if (token) {
    await DB.logoutUser(token);
  }
}

function readAuthToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader) {
    return authHeader.split(" ")[1];
  }
  return null;
}

module.exports = { authRouter, setAuthUser, setAuth, passwordProblem };
