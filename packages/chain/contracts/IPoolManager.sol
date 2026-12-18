// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

// The slice of Uniswap v4's PoolManager the wallet uses. Currency and hooks are plain addresses
// (v4's Currency and IHooks are address types, so the ABI is the same), native HYPE is address(0),
// and BalanceDelta is returned as its underlying int256: amount0 in the high 128 bits, amount1 in
// the low 128, both from the caller's side (negative is owed to the pool manager).
// Selectors checked against the PoolManager deployed on Elysium (see docs/RESEARCH.md).

struct PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct SwapParams {
    bool zeroForOne;
    /// negative for exact input
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

interface IPoolManager {
    function unlock(bytes calldata data) external returns (bytes memory);
    function swap(PoolKey memory key, SwapParams memory params, bytes calldata hookData) external returns (int256 swapDelta);
    function sync(address currency) external;
    function settle() external payable returns (uint256 paid);
    function take(address currency, address to, uint256 amount) external;
}

interface IUnlockCallback {
    function unlockCallback(bytes calldata data) external returns (bytes memory);
}
