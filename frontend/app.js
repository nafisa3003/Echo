// Chirp — app.js
// UI logic and sample data.
// Real backend/WebSocket wiring can replace the placeholder send logic later.


// SAMPLE DATA


const SAMPLE_USERS = [
  {
    username: "bob",
    online: true,
    lastMessage: "omg yes, the pink glow is so cute 🩷",
    unread: 0,
  },
  {
    username: "carol",
    online: true,
    lastMessage: "see you at 6!",
    unread: 2,
  },
  {
    username: "admin",
    online: false,
    lastMessage: "welcome to chirp ✨",
    unread: 0,
  },
];

const SAMPLE_MESSAGES = {
  bob: [
    {
      fromMe: false,
      content: "hey! did you see the new chirp mockups? 👀",
      time: "10:02 AM",
    },
    {
      fromMe: true,
      content: "omg yes, the pink glow is so cute 🩷",
      time: "10:03 AM",
    },
  ],

  carol: [
    {
      fromMe: false,
      content: "see you at 6!",
      time: "9:41 AM",
    },
  ],

  admin: [
    {
      fromMe: false,
      content: "welcome to chirp ✨",
      time: "Yesterday",
    },
  ],
};

// EMOJI DATA

const EMOJI_CATEGORIES = {
  faces: {
    title: "Smileys & People",
    emojis: ["😀", "😂", "🥹", "😍", "😘", "😎", "🤔", "😴", "🥳", "😭", "😡", "🤩", "🤪", "🥺", "🤯", "🫠"]
  },
  gestures: {
    title: "Gestures",
    emojis: ["👋", "👍", "👎", "👏", "🙌", "🙏", "🤝", "💪", "👊", "✊", "👈", "👉", "👆", "👇", "🫡", "🤏"]
  },
  hearts: {
    title: "Hearts & Reactions",
    emojis: ["🩷", "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "💔", "❤️‍🔥", "💕", "✨", "🔥", "🎉", "🌟", "💥"]
  },
  objects: {
    title: "Objects & Food",
    emojis: ["👀", "💀", "🐣", "🌸", "🍓", "☕", "🍕", "🍔", "🍟", "🧋", "🍺", "🎈", "🎁", "📱", "💻", "🚀"]
  }
};

// STATE
let activeChatUser = "bob";


// EMOJI PICKER

function renderEmojiGrid() {
  const container = document.getElementById("emoji-grid-container");

  if (!container) return;

  container.innerHTML = "";

  Object.keys(EMOJI_CATEGORIES).forEach((key) => {
    const category = EMOJI_CATEGORIES[key];

    // Category section
    const section = document.createElement("div");
    section.id = `emoji-cat-${key}`;

    // Category title
    const title = document.createElement("div");
    title.className = "font-medium mb-1 text-[var(--text-muted)]";
    title.textContent = category.title;

    section.appendChild(title);

    // Emoji grid
    const grid = document.createElement("div");
    grid.className = "grid grid-cols-8 gap-1";

    category.emojis.forEach((emoji) => {
      const button = document.createElement("button");

      button.type = "button";
      button.className =
        "w-8 h-8 flex items-center justify-center text-lg rounded hover:bg-[var(--surface)] hover:scale-110 transition-transform";

      button.textContent = emoji;

      button.addEventListener("click", () => {
        insertEmoji(emoji);
      });

      grid.appendChild(button);
    });

    section.appendChild(grid);
    container.appendChild(section);
  });
}

function scrollToCategory(categoryKey) {
  const target = document.getElementById(`emoji-cat-${categoryKey}`);

  if (target) {
    target.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }
}

function toggleEmojiPicker() {
  const picker = document.getElementById("emoji-picker");

  if (!picker) return;

  picker.classList.toggle("hidden");
}

function insertEmoji(emoji) {
  const input = document.getElementById("message-input");

  if (!input) return;

  input.value += emoji;
  input.focus();
}

// USER LIST

function renderUserList(filter = "") {
  const container = document.getElementById("user-list");

  if (!container) return;

  const query = filter.trim().toLowerCase();

  const filteredUsers = SAMPLE_USERS.filter((user) =>
    user.username.toLowerCase().includes(query)
  );

  container.innerHTML = filteredUsers
    .map((user) => {
      const isActive = user.username === activeChatUser;

      return `
        <button
          type="button"
          onclick="selectChatUser('${user.username}')"
          class="w-full flex items-center gap-3 p-2.5 rounded-2xl text-left transition-colors ${
            isActive
              ? "bg-[var(--primary)]/15"
              : "hover:bg-[var(--surface-2)]"
          }"
        >
          <div class="relative shrink-0">
            <div class="avatar">
              <div class="w-11 h-11 rounded-full">
                <img
                  src="https://api.dicebear.com/9.x/thumbs/svg?seed=${encodeURIComponent(
                    user.username
                  )}"
                  alt="${user.username} avatar"
                />
              </div>
            </div>

            ${
              user.online
                ? `
                  <span
                    class="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[var(--online)] border-2 border-[var(--surface)]"
                  ></span>
                `
                : ""
            }
          </div>

          <div class="flex-1 min-w-0">
            <p class="text-sm font-semibold truncate">
              ${user.username}
            </p>

            <p class="text-xs text-[var(--text-muted)] truncate">
              ${user.lastMessage}
            </p>
          </div>

          ${
            user.unread > 0
              ? `
                <span
                  class="shrink-0 min-w-[20px] h-5 px-1.5 rounded-full bg-[var(--primary)] text-white text-[10px] font-bold flex items-center justify-center"
                >
                  ${user.unread}
                </span>
              `
              : ""
          }
        </button>
      `;
    })
    .join("");
}

function filterUserList(query) {
  renderUserList(query);
}

// CHAT HEADER

function renderChatHeader(username) {
  const user = SAMPLE_USERS.find((item) => item.username === username);

  const avatar = document.getElementById("chat-header-avatar");
  const name = document.getElementById("chat-header-name");
  const status = document.getElementById("chat-header-status");

  if (!avatar || !name || !status) return;

  avatar.src = `https://api.dicebear.com/9.x/thumbs/svg?seed=${encodeURIComponent(
    username
  )}`;

  avatar.alt = `${username} avatar`;

  name.textContent = username;

  if (user?.online) {
    status.innerHTML = `
      <span class="w-1.5 h-1.5 rounded-full bg-[var(--online)] inline-block"></span>
      online
    `;

    status.className =
      "text-xs text-[var(--online)] flex items-center gap-1";
  } else {
    status.innerHTML = `
      <span class="w-1.5 h-1.5 rounded-full bg-[var(--text-muted)] inline-block"></span>
      offline
    `;

    status.className =
      "text-xs text-[var(--text-muted)] flex items-center gap-1";
  }
}

// MESSAGES

function renderMessages(username) {
  const container = document.getElementById("messages");

  if (!container) return;

  const messages = SAMPLE_MESSAGES[username] || [];

  // Render messages only.
  // The typing indicator is re-added afterward.
  container.innerHTML = messages
    .map((message) => {
      if (message.fromMe) {
        return `
          <div class="flex justify-end">
            <div class="max-w-xs sm:max-w-sm">
              <div class="bubble-sent bg-[var(--primary)] text-white px-4 py-2.5 text-sm">
                ${message.content}
              </div>

              <p class="text-[10px] text-[var(--text-muted)] mt-1 mr-2 text-right">
                ${message.time}
              </p>
            </div>
          </div>
        `;
      }

      return `
        <div class="flex justify-start">
          <div class="max-w-xs sm:max-w-sm">
            <div class="bubble-received bg-[var(--surface-2)] px-4 py-2.5 text-sm">
              ${message.content}
            </div>

            <p class="text-[10px] text-[var(--text-muted)] mt-1 ml-2">
              ${message.time}
            </p>
          </div>
        </div>
      `;
    })
    .join("");

  // Recreate typing indicator because innerHTML removed it.
  const typingIndicator = document.createElement("div");

  typingIndicator.id = "typing-indicator";
  typingIndicator.className = "hidden flex justify-start";

  typingIndicator.innerHTML = `
    <div class="bubble-received bg-[var(--surface-2)] px-4 py-3 flex gap-1 items-center">
      <span class="w-1.5 h-1.5 rounded-full bg-[var(--text-muted)] typing-dot"></span>
      <span class="w-1.5 h-1.5 rounded-full bg-[var(--text-muted)] typing-dot"></span>
      <span class="w-1.5 h-1.5 rounded-full bg-[var(--text-muted)] typing-dot"></span>
    </div>
  `;

  container.appendChild(typingIndicator);

  // Scroll to newest message.
  container.scrollTop = container.scrollHeight;
}

// CHAT SELECTION

function selectChatUser(username) {
  const userExists = SAMPLE_USERS.some(
    (user) => user.username === username
  );

  if (!userExists) return;

  activeChatUser = username;

  const searchInput = document.getElementById("sidebar-search");
  const currentFilter = searchInput ? searchInput.value : "";

  renderUserList(currentFilter);
  renderChatHeader(username);
  renderMessages(username);

  // Mark messages as read when opening the conversation.
  const user = SAMPLE_USERS.find((item) => item.username === username);

  if (user) {
    user.unread = 0;
  }

  renderUserList(currentFilter);
}

// MESSAGE SENDING

function setupMessageForm() {
  const form = document.getElementById("message-form");
  const input = document.getElementById("message-input");

  if (!form || !input) return;

  form.addEventListener("submit", (event) => {
    event.preventDefault();

    const content = input.value.trim();

    if (!content) return;

    // Placeholder local send.
    // Later this can be replaced with WebSocket/backend logic.

    SAMPLE_MESSAGES[activeChatUser] =
      SAMPLE_MESSAGES[activeChatUser] || [];

    SAMPLE_MESSAGES[activeChatUser].push({
      fromMe: true,
      content,
      time: new Date().toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      }),
    });

    renderMessages(activeChatUser);

    input.value = "";

    const picker = document.getElementById("emoji-picker");

    if (picker) {
      picker.classList.add("hidden");
    }

    input.focus();
  });
}

// EMOJI PICKER — OUTSIDE CLICK

function setupEmojiPickerOutsideClick() {
  document.addEventListener("click", (event) => {
    const picker = document.getElementById("emoji-picker");

    if (!picker) return;

    const trigger = event.target.closest(
      '[onclick="toggleEmojiPicker()"]'
    );

    if (!picker.contains(event.target) && !trigger) {
      picker.classList.add("hidden");
    }
  });
}

// INITIALIZATION

document.addEventListener("DOMContentLoaded", () => {
  renderUserList();
  renderChatHeader(activeChatUser);
  renderMessages(activeChatUser);

  renderEmojiGrid();

  setupMessageForm();
  setupEmojiPickerOutsideClick();
});