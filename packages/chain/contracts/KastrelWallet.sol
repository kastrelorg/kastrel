// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IPoolManager, IUnlockCallback, PoolKey, SwapParams} from "./IPoolManager.sol";

interface IERC20Balance {
    function balanceOf(address account) external view returns (uint256);
}

interface IERC1271 {
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4);
}

interface IWalletFactory {
    function paused() external view returns (bool);
    /// what the wallet being created right now is made of
    function setup() external view returns (address owner, IPoolManager poolManager, IPoolManager launchPoolManager);
}

/**
 * @title KastrelWallet
 * @notice One per user: the address the user deposits to, held by a contract the user owns.
 *
 * Three roles:
 * - owner, the user's own key: everything. Withdraw anywhere at any time, approve pools, set the
 *   agent's daily caps, set or remove the agent. Nothing can pause the owner.
 * - operator, the agent's signer: swap only, through the two Uniswap v4 PoolManagers fixed at
 *   deployment, in pools the owner approved, inside per-currency daily caps the owner set (zero
 *   until set). The swap is built here rather than passed in, so its output can only be taken back
 *   to this wallet. No operator path sends anything out.
 * - guardian, the platform, on the factory: can stop every operator at once. Nothing else.
 *
 * Owner actions can also be relayed with an EIP-712 signature, so a user with no gas on this chain
 * can still withdraw or change settings. Any call the owner sends directly cancels every signature
 * still waiting, so the same withdrawal cannot be paid twice.
 */
contract KastrelWallet is IUnlockCallback {
    address public immutable owner;
    address public immutable factory;
    // Elysium has two busy v4 deployments: one holds HYPE/USDC, the other the launchpad tokens
    IPoolManager public immutable poolManager;
    IPoolManager public immutable launchPoolManager;

    // v4's price bounds, one step inside: "no price limit" for an exact-input swap
    uint160 internal constant MIN_SQRT_PRICE_LIMIT = 4295128739 + 1;
    uint160 internal constant MAX_SQRT_PRICE_LIMIT = 1461446703485210103287273052203988822378723970342 - 1;

    bytes32 internal constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 internal constant RELAY_TYPEHASH = keccak256("Relay(bytes data,uint256 nonce,uint256 deadline)");
    // secp256k1n / 2: higher s values are the malleable twin of a valid signature
    uint256 internal constant HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    struct Cap {
        uint128 perDay;
        uint128 spent;
        uint64 day;
    }

    address public operator;
    uint256 public nonce;
    mapping(address manager => mapping(bytes32 poolId => bool)) public poolAllowed;
    mapping(address currency => Cap) public caps;

    uint256 private _lock = 1;
    /// the pool manager being unlocked right now, zero outside a swap
    address private transient _unlocking;

    event NativeReceived(address indexed from, uint256 amount);
    event Withdrawn(address indexed currency, address indexed to, uint256 amount);
    event OperatorSet(address indexed operator);
    event PoolSet(address indexed manager, bytes32 indexed poolId, address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks, bool allowed);
    event CapSet(address indexed currency, uint128 perDay);
    event Swapped(address indexed by, address indexed currencyIn, address indexed currencyOut, uint256 amountIn, uint256 amountOut);
    event Relayed(uint256 nonce);

    error NotOwner();
    error NotOperator();
    error NotPoolManager();
    error UnknownPoolManager();
    error OperatorsPaused();
    error PoolNotAllowed();
    error ZeroAmount();
    error SelfTransfer();
    error OverDailyCap(uint256 left);
    error InsufficientOutput(uint256 got, uint256 min);
    error SpentTooMuch(uint256 spent, uint256 max);
    error TransferFailed();
    error Expired();
    error BadSignature();
    error Reentrancy();

    modifier onlyOwner() {
        // address(this) is the owner acting through relay(), after its signature was checked
        if (msg.sender != owner && msg.sender != address(this)) revert NotOwner();
        _dropRelays();
        _;
    }

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    /// No arguments, so every wallet has the same creation code and anyone can work out its address
    /// from the owner alone, without asking a node.
    constructor() {
        factory = msg.sender;
        (owner, poolManager, launchPoolManager) = IWalletFactory(msg.sender).setup();
    }

    /// Native HYPE deposits. Reads no storage, so it stays inside the 2300 gas a `transfer` forwards.
    /// The wallet's own sends and whatever arrives during a swap are not deposits: Swapped has those.
    receive() external payable {
        if (_unlocking == address(0) && msg.sender != address(this) && !_isManager(msg.sender)) emit NativeReceived(msg.sender, msg.value);
    }

    // ---- owner

    function withdraw(address currency, address to, uint256 amount) external onlyOwner nonReentrant {
        if (amount == 0) revert ZeroAmount();
        // sending to itself would read as a fresh deposit to anyone counting inflows
        if (to == address(this)) revert SelfTransfer();
        _pay(currency, to, amount);
        emit Withdrawn(currency, to, amount);
    }

    function setOperator(address operator_) external onlyOwner {
        operator = operator_;
        emit OperatorSet(operator_);
    }

    function setPool(address manager, PoolKey calldata key, bool allowed) external onlyOwner {
        if (!_isManager(manager)) revert UnknownPoolManager();
        bytes32 id = keccak256(abi.encode(key));
        poolAllowed[manager][id] = allowed;
        emit PoolSet(manager, id, key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks, allowed);
    }

    /// What the operator may sell of `currency` per UTC day, in its base units. Zero stops it.
    function setCap(address currency, uint128 perDay) external onlyOwner {
        caps[currency].perDay = perDay;
        emit CapSet(currency, perDay);
    }

    // ---- swaps

    /**
     * Exact-input swap in one v4 pool. The owner may use any pool without a cap; the operator only
     * an approved pool, inside the cap, and never while the guardian has paused operators.
     * Checked after the fact against real balances: at most `amountIn` left, at least `minOut` came in.
     * After `deadline` it does nothing, so a transaction that got stuck cannot fill at an old price.
     */
    function swap(address manager, PoolKey calldata key, bool zeroForOne, uint128 amountIn, uint128 minOut, uint256 deadline)
        external
        nonReentrant
        returns (uint256 amountOut)
    {
        if (block.timestamp > deadline) revert Expired();
        if (!_isManager(manager)) revert UnknownPoolManager();
        _dropRelays();
        bool byOwner = msg.sender == owner || msg.sender == address(this);
        address cIn = zeroForOne ? key.currency0 : key.currency1;
        address cOut = zeroForOne ? key.currency1 : key.currency0;
        if (!byOwner) {
            if (msg.sender != operator) revert NotOperator();
            if (IWalletFactory(factory).paused()) revert OperatorsPaused();
            if (!poolAllowed[manager][keccak256(abi.encode(key))]) revert PoolNotAllowed();
        }
        if (amountIn == 0 || minOut == 0) revert ZeroAmount();
        if (!byOwner) _spend(cIn, amountIn);

        uint256 inBefore = _balance(cIn);
        uint256 outBefore = _balance(cOut);
        _unlocking = manager;
        IPoolManager(manager).unlock(abi.encode(key, zeroForOne, amountIn));
        _unlocking = address(0);

        uint256 spent = _fall(inBefore, _balance(cIn));
        if (spent > amountIn) revert SpentTooMuch(spent, amountIn);
        amountOut = _fall(_balance(cOut), outBefore);
        if (amountOut < minOut) revert InsufficientOutput(amountOut, minOut);
        emit Swapped(msg.sender, cIn, cOut, spent, amountOut);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        // zero outside a swap, and nobody calls from the zero address
        if (msg.sender != _unlocking) revert NotPoolManager();
        (PoolKey memory key, bool zeroForOne, uint128 amountIn) = abi.decode(data, (PoolKey, bool, uint128));
        IPoolManager manager = IPoolManager(msg.sender);
        int256 delta = manager.swap(
            key,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(uint256(amountIn)),
                sqrtPriceLimitX96: zeroForOne ? MIN_SQRT_PRICE_LIMIT : MAX_SQRT_PRICE_LIMIT
            }),
            ""
        );
        // a hook can move either side, so both are squared whatever their sign
        _clear(manager, key.currency0, int128(delta >> 128));
        _clear(manager, key.currency1, int128(delta));
        return "";
    }

    function capLeft(address currency) public view returns (uint256) {
        Cap memory c = caps[currency];
        uint256 spent = c.day == block.timestamp / 1 days ? c.spent : 0;
        return c.perDay > spent ? c.perDay - spent : 0;
    }

    // ---- relayed owner actions

    function domainSeparator() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256("KastrelWallet"), keccak256("1"), block.chainid, address(this)));
    }

    function relayDigest(bytes calldata data, uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        bytes32 structHash = keccak256(abi.encode(RELAY_TYPEHASH, keccak256(data), nonce_, deadline));
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(), structHash));
    }

    /// Runs `data` as a call from the owner, given the owner's signature over it. Anyone may submit it.
    function relay(bytes calldata data, uint256 deadline, bytes calldata signature) external returns (bytes memory) {
        if (block.timestamp > deadline) revert Expired();
        uint256 n = nonce;
        if (!_isOwnerSignature(relayDigest(data, n, deadline), signature)) revert BadSignature();
        nonce = n + 1;
        emit Relayed(n);
        (bool ok, bytes memory ret) = address(this).call(data);
        if (!ok) {
            assembly {
                revert(add(ret, 0x20), mload(ret))
            }
        }
        return ret;
    }

    // ---- internals

    /// A direct call from the owner makes every signature still waiting worthless.
    function _dropRelays() internal {
        if (msg.sender == owner) ++nonce;
    }

    function _spend(address currency, uint256 amount) internal {
        Cap storage c = caps[currency];
        uint64 today = uint64(block.timestamp / 1 days);
        if (c.day != today) {
            c.day = today;
            c.spent = 0;
        }
        uint256 next = uint256(c.spent) + amount;
        if (next > c.perDay) revert OverDailyCap(c.perDay > c.spent ? c.perDay - c.spent : 0);
        c.spent = uint128(next);
    }

    /// Negative: the wallet owes the pool manager, so pay it. Positive: take what is owed, to here.
    function _clear(IPoolManager manager, address currency, int128 amount) internal {
        if (amount < 0) {
            uint256 owed = uint256(uint128(-amount));
            if (currency == address(0)) {
                // a hook may have left a token synced, and v4 then refuses native payment
                manager.sync(address(0));
                manager.settle{value: owed}();
            } else {
                manager.sync(currency);
                _pay(currency, address(manager), owed);
                manager.settle();
            }
        } else if (amount > 0) {
            manager.take(currency, address(this), uint256(uint128(amount)));
        }
    }

    function _isManager(address a) internal view returns (bool) {
        return a == address(poolManager) || a == address(launchPoolManager);
    }

    /// a - b, or zero when b is larger
    function _fall(uint256 a, uint256 b) internal pure returns (uint256) {
        return a > b ? a - b : 0;
    }

    function _balance(address currency) internal view returns (uint256) {
        return currency == address(0) ? address(this).balance : IERC20Balance(currency).balanceOf(address(this));
    }

    function _pay(address currency, address to, uint256 amount) internal {
        if (currency == address(0)) {
            (bool sent,) = to.call{value: amount}("");
            if (!sent) revert TransferFailed();
            return;
        }
        // a call to an address with no code "succeeds" and moves nothing
        if (currency.code.length == 0) revert TransferFailed();
        (bool ok, bytes memory ret) = currency.call(abi.encodeWithSelector(0xa9059cbb, to, amount));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }

    function _isOwnerSignature(bytes32 digest, bytes calldata signature) internal view returns (bool) {
        // the key first: an account with EIP-7702 code has code and is still owned by its key
        if (_signedByKey(digest, signature)) return true;
        if (owner.code.length == 0) return false;
        try IERC1271(owner).isValidSignature(digest, signature) returns (bytes4 magic) {
            return magic == IERC1271.isValidSignature.selector;
        } catch {
            return false;
        }
    }

    function _signedByKey(bytes32 digest, bytes calldata signature) internal view returns (bool) {
        if (signature.length != 65) return false;
        bytes32 r = bytes32(signature[0:32]);
        bytes32 s = bytes32(signature[32:64]);
        uint8 v = uint8(signature[64]);
        if (uint256(s) > HALF_N || (v != 27 && v != 28)) return false;
        address signer = ecrecover(digest, v, r, s);
        return signer != address(0) && signer == owner;
    }
}
