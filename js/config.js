// ============================================================
// ДОТОЧИ - config.js  (the only file you normally need to edit)
// ============================================================
window.DOPUSK_CONFIG = {
  // Numeric id of the VK mini-app that will host this game. Until it is set
  // the share card / story are sent WITHOUT a link back to the game.
  // (Fill it in after the app is created in the VK developer console.)
  VK_APP_ID: 54941178,
  // Shown on the share card as "where to play".
  GAME_NAME_ON_CARD: 'ВКонтакте → Игры → ДОТОЧИ',
  // true -> console logging of VK Bridge calls (never enable for release)
  // Payments backend (VK votes). Empty -> the paid-attempt button stays hidden.
  PAY_BACKEND_URL: 'https://nikita-vk-payments.onrender.com',
  // Price shown on the button (must equal the price in the server catalog), in VK votes.
  PAY_PRICE: 3,
  // true -> ads are replaced by a 3 s stub (for local/in-chat test builds ONLY; keep false for release)
  MOCK_ADS: false,
  DEBUG: false
};
