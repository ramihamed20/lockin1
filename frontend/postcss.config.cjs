module.exports = {
  plugins: [
    require("tailwindcss")(),
    require("autoprefixer")(),
    require("./scripts/dedupe-css.cjs")()
  ]
};
