/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        navy: {
          900: "#0F2137",
          800: "#1B3A63",
        },
        emerald: {
          600: "#0FA968",
          700: "#0C8C56",
        },
      },
    },
  },
  plugins: [],
};
