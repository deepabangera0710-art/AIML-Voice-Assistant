/* ══════════════════════════════════════════════════════════════
   Firebase Authentication Configuration & Service
   Paste your Firebase SDK config object below.
   ══════════════════════════════════════════════════════════════ */
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyCVpUZJW6XDClOm47pTKiENvpeUQBw3lN8",
  authDomain: "aiml-assistant.firebaseapp.com",
  projectId: "aiml-assistant",
  storageBucket: "aiml-assistant.firebasestorage.app",
  messagingSenderId: "470842767501",
  appId: "1:470842767501:web:95dfce5a5180fc7a2e0ac4"

};

window.FirebaseAuthService = {
  _initialized: false,

  isConfigured() {
    const cfg = window.FIREBASE_CONFIG;
    return Boolean(
      typeof firebase !== "undefined" &&
      cfg &&
      cfg.apiKey &&
      !cfg.apiKey.startsWith("YOUR_")
    );
  },

  init() {
    if (this._initialized || !this.isConfigured()) return this._initialized;
    if (!firebase.apps.length) {
      firebase.initializeApp(window.FIREBASE_CONFIG);
    }
    this._initialized = true;
    return true;
  },

  formatError(err) {
    const code = err?.code || "";
    const host = window.location.hostname;
    const map = {
      "auth/invalid-email": "Please enter a valid email address.",
      "auth/user-not-found": "No account found with this email. Click 'New student? Create account' below.",
      "auth/wrong-password": "Incorrect password. Please try again.",
      "auth/invalid-credential": "Invalid email or password.",
      "auth/email-already-in-use": "An account with this email already exists. Try signing in.",
      "auth/weak-password": "Password should be at least 6 characters.",
      "auth/operation-not-allowed": "This sign-in method is not enabled in Firebase Console (Authentication → Sign-in method).",
      "auth/operation-not-supported-in-this-environment": "Open the app via http://localhost:5500 (not file://).",
      "auth/too-many-requests": "Too many attempts. Please wait a moment and try again.",
      "auth/network-request-failed": "Network error. Check your internet connection.",
      "auth/popup-closed-by-user": "Google sign-in popup was closed before completing.",
      "auth/cancelled-popup-request": "Sign-in request was cancelled.",
      "auth/popup-blocked": "Pop-up was blocked by your browser. Allow pop-ups and try again.",
      "auth/unauthorized-domain": `Domain '${host}' is not authorized in Firebase. Open http://localhost:5500 or add '${host}' in Firebase Console → Authentication → Settings → Authorized domains.`
    };
    return map[code] || err?.message || "Authentication failed.";
  },

  async signInWithEmail(email, password) {
    if (!this.init()) throw new Error("Firebase SDK is not configured yet. Paste your Firebase config into frontend/js/firebase-config.js.");
    const cred = await firebase.auth().signInWithEmailAndPassword(email, password);
    return cred.user;
  },

  async signUpWithEmail(email, password) {
    if (!this.init()) throw new Error("Firebase SDK is not configured yet. Paste your Firebase config into frontend/js/firebase-config.js.");
    const cred = await firebase.auth().createUserWithEmailAndPassword(email, password);
    return cred.user;
  },

  async signInWithGoogle() {
    if (!this.init()) throw new Error("Firebase SDK is not configured yet. Paste your Firebase config into frontend/js/firebase-config.js.");
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    try {
      const cred = await firebase.auth().signInWithPopup(provider);
      return cred.user;
    } catch (err) {
      if (err?.code === "auth/popup-blocked") {
        await firebase.auth().signInWithRedirect(provider);
        return null;
      }
      throw err;
    }
  },

  async handleRedirectResult() {
    if (!this.init()) return null;
    const res = await firebase.auth().getRedirectResult();
    return res?.user || null;
  },

  async resetPassword(email) {
    if (!this.init()) throw new Error("Firebase SDK is not configured yet. Paste your Firebase config into frontend/js/firebase-config.js.");
    await firebase.auth().sendPasswordResetEmail(email);
  },

  async signOut() {
    if (this.init()) {
      await firebase.auth().signOut();
    }
  },

  onAuthStateChanged(callback) {
    if (!this.init()) return;
    firebase.auth().onAuthStateChanged(callback);
  }
};
