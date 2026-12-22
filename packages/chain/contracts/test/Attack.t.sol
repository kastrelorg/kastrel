// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IPoolManager, PoolKey, SwapParams} from "../IPoolManager.sol";
import {KastrelWallet} from "../KastrelWallet.sol";
import {KastrelWalletFactory} from "../KastrelWalletFactory.sol";
import {Base, Vm} from "./Base.sol";
import {MockERC20} from "./Mocks.sol";

struct ModifyLiquidityParams {
    int24 tickLower;
    int24 tickUpper;
    int256 liquidityDelta;
    bytes32 salt;
}

interface IPM {
    function initialize(PoolKey memory key, uint160 sqrtPriceX96) external returns (int24);
    function modifyLiquidity(PoolKey memory key, ModifyLiquidityParams memory p, bytes calldata hookData) external returns (int256, int256);
    function unlock(bytes calldata data) external returns (bytes memory);
    function sync(address currency) external;
    function settle() external payable returns (uint256);
    function take(address currency, address to, uint256 amount) external;
}

/// Adds full range liquidity to a pool of the real PoolManager.
contract LP {
    function add(IPM pm, PoolKey memory key, int256 l) external payable {
        pm.unlock(abi.encode(pm, key, l));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (IPM pm, PoolKey memory key, int256 l) = abi.decode(data, (IPM, PoolKey, int256));
        int24 edge = (887272 / key.tickSpacing) * key.tickSpacing;
        (int256 d,) = pm.modifyLiquidity(key, ModifyLiquidityParams(-edge, edge, l, 0), "");
        _pay(pm, key.currency0, int128(d >> 128));
        _pay(pm, key.currency1, int128(d));
        return "";
    }

    function _pay(IPM pm, address c, int128 d) internal {
        if (d > 0) pm.take(c, address(this), uint128(d));
        if (d >= 0) return;
        uint256 owed = uint128(-d);
        pm.sync(c);
        if (c == address(0)) pm.settle{value: owed}();
        else {
            MockERC20(c).transfer(address(pm), owed);
            pm.settle();
        }
    }

    receive() external payable {}
}

/// One hook with a switch for each attack. Permissions come from the address it is etched at.
contract AttackHook {
    enum Mode { None, LeaveSynced, DonateNative, TakeOutput, Reenter, TakeTooMuchOutput }

    Mode public mode;
    IPM public pm;
    KastrelWallet public target;
    address public token;
    bytes public relayData;
    uint256 public relayDeadline;
    bytes public relaySig;
    PoolKey internal key;
    bytes4[6] public results;

    function set(Mode m, IPM pm_, KastrelWallet w, address token_) external {
        (mode, pm, target, token) = (m, pm_, w, token_);
    }

    function arm(PoolKey calldata k, bytes calldata data, uint256 deadline, bytes calldata sig) external {
        key = k;
        (relayData, relayDeadline, relaySig) = (data, deadline, sig);
    }

    function beforeSwap(address, PoolKey calldata, SwapParams calldata, bytes calldata) external returns (bytes4, int256, uint24) {
        return (this.beforeSwap.selector, 0, 0);
    }

    function _sel(bytes memory why) internal pure returns (bytes4) {
        return why.length < 4 ? bytes4(0) : bytes4(why);
    }

    function _try(uint256 i, address to, bytes memory data) internal {
        (bool ok, bytes memory why) = to.call(data);
        results[i] = ok ? bytes4(0x11111111) : _sel(why);
    }

    function afterSwap(address, PoolKey calldata k, SwapParams calldata p, int256 delta, bytes calldata) external returns (bytes4, int128) {
        if (mode == Mode.LeaveSynced) pm.sync(token);
        if (mode == Mode.DonateNative) {
            (bool sent,) = address(target).call{value: 1 ether}("");
            require(sent);
        }
        if (mode == Mode.TakeOutput || mode == Mode.TakeTooMuchOutput) {
            // the unspecified side of an exact-input swap is the output
            int128 out = p.zeroForOne ? int128(delta) : int128(delta >> 128);
            int128 fee = mode == Mode.TakeOutput ? out / 2 : out + 5 ether;
            pm.take(p.zeroForOne ? k.currency1 : k.currency0, address(this), uint128(fee));
            return (this.afterSwap.selector, fee);
        }
        if (mode == Mode.Reenter) {
            _try(0, address(target), abi.encodeCall(KastrelWallet.swap, (address(pm), key, true, 1 ether, 1, block.timestamp)));
            _try(1, address(target), abi.encodeCall(KastrelWallet.withdraw, (address(0), address(this), 1 ether)));
            _try(2, address(target), abi.encodeCall(KastrelWallet.unlockCallback, (abi.encode(key, true, uint128(1 ether)))));
            _try(3, address(pm), abi.encodeCall(IPM.unlock, (abi.encode(key, true, uint128(1 ether)))));
            _try(4, address(target), abi.encodeCall(KastrelWallet.relay, (relayData, relayDeadline, relaySig)));
            _try(5, address(target), abi.encodeCall(KastrelWallet.setCap, (address(0), type(uint128).max)));
        }
        return (this.afterSwap.selector, 0);
    }

    receive() external payable {}
}

contract FeeToken is MockERC20 {
    mapping(address => bool) internal free;

    function setFree(address a) external {
        free[a] = true;
    }

    function transfer(address to, uint256 amount) public override returns (bool) {
        if (free[msg.sender]) return super.transfer(to, amount);
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount - amount / 100;
        emit Transfer(msg.sender, to, amount - amount / 100);
        return true;
    }
}

/**
 * Attacks on the wallet through the real Uniswap v4: scripts/attack.ts reads the two PoolManagers'
 * bytecode from Elysium and puts it at their own addresses. The hook is the attacker's.
 */
contract AttackTest is Base {
    IPM internal constant PM = IPM(0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1);
    IPM internal constant LAUNCH = IPM(0x5c54A7293D96B11a29A0256eE8dfdBC3059637Da);
    uint160 internal constant ONE = 79228162514264337593543950336;
    uint256 internal constant OWNER_KEY = 0xA11CE;
    address internal constant thief = address(0xBAD1);
    // afterSwap and afterSwapReturnsDelta
    address payable internal constant HOOK = payable(address((uint160(0xAAAA) << 144) | (1 << 6) | (1 << 2)));

    address internal owner;
    address internal agent = address(0xA6E47);
    MockERC20 internal kastr;
    KastrelWalletFactory internal factory;
    KastrelWallet internal wallet;
    LP internal lp;
    PoolKey internal plain;
    PoolKey internal hooked;
    AttackHook internal hook = AttackHook(HOOK);

    function setUp() public {
        vm.warp(30 days);
        owner = vm.addr(OWNER_KEY);
        kastr = new MockERC20();
        factory = new KastrelWalletFactory(IPoolManager(address(PM)), IPoolManager(address(LAUNCH)), address(this));
        wallet = KastrelWallet(payable(factory.create(owner)));
        vm.deal(address(wallet), 10 ether);
        kastr.mint(address(wallet), 100 ether);
        lp = new LP();
        vm.deal(address(lp), 1_000_000 ether);
        kastr.mint(address(lp), 1_000_000 ether);
        vm.etch(HOOK, type(AttackHook).runtimeCode);
        plain = PoolKey(address(0), address(kastr), 3000, 60, address(0));
        hooked = PoolKey(address(0), address(kastr), 3000, 60, HOOK);
        PM.initialize(plain, ONE);
        PM.initialize(hooked, ONE);
        lp.add(PM, plain, 10_000 ether);
        lp.add(PM, hooked, 10_000 ether);
        vm.prank(owner);
        wallet.setOperator(agent);
        vm.prank(owner);
        wallet.setPool(address(PM), plain, true);
        vm.prank(owner);
        wallet.setPool(address(PM), hooked, true);
        vm.prank(owner);
        wallet.setCap(address(0), 5 ether);
        vm.prank(owner);
        wallet.setCap(address(kastr), 50 ether);
        vm.deal(HOOK, 5 ether);
    }

    function _signed(bytes memory data, uint256 deadline) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_KEY, wallet.relayDigest(data, wallet.nonce(), deadline));
        return abi.encodePacked(r, s, v);
    }

    // ---- controls: the real manager and the wallet get along

    function test_both_directions_work_for_the_operator() public {
        vm.prank(agent);
        uint256 got = wallet.swap(address(PM), plain, true, 1 ether, 0.99 ether, block.timestamp);
        eq(address(wallet).balance, 9 ether, "HYPE");
        eq(kastr.balanceOf(address(wallet)), 100 ether + got, "KASTR");
        vm.prank(agent);
        uint256 back = wallet.swap(address(PM), plain, false, uint128(got), 0.98 ether, block.timestamp);
        eq(address(wallet).balance, 9 ether + back, "HYPE back");
    }

    function test_a_hook_that_halves_the_output_is_stopped_by_min_out() public {
        hook.set(AttackHook.Mode.TakeOutput, PM, wallet, address(kastr));
        vm.prank(agent);
        (bool ok1, bytes memory why) = address(wallet).call(abi.encodeCall(KastrelWallet.swap, (address(PM), hooked, true, 1 ether, 0.9 ether, block.timestamp)));
        ok(!ok1 && bytes4(why) == KastrelWallet.InsufficientOutput.selector, "minOut held");
    }

    function test_a_hook_that_makes_the_wallet_owe_the_output_is_reverted() public {
        hook.set(AttackHook.Mode.TakeTooMuchOutput, PM, wallet, address(kastr));
        vm.prank(agent);
        (bool ok1, bytes memory why) = address(wallet).call(abi.encodeCall(KastrelWallet.swap, (address(PM), hooked, true, 1 ether, 1, block.timestamp)));
        ok(!ok1 && bytes4(why) == KastrelWallet.InsufficientOutput.selector, "reverted on output");
        eq(kastr.balanceOf(address(wallet)), 100 ether, "KASTR untouched");
        eq(address(wallet).balance, 10 ether, "HYPE untouched");
    }

    function test_a_hook_cannot_reenter_anything_that_matters() public {
        hook.set(AttackHook.Mode.Reenter, PM, wallet, address(kastr));
        // even with the hook itself as operator
        vm.prank(owner);
        wallet.setOperator(HOOK);
        bytes memory data = abi.encodeCall(KastrelWallet.withdraw, (address(0), thief, 1 ether));
        hook.arm(plain, data, block.timestamp + 1 hours, _signed(data, block.timestamp + 1 hours));
        vm.prank(HOOK);
        wallet.swap(address(PM), hooked, true, 1 ether, 1, block.timestamp);
        ok(hook.results(0) == KastrelWallet.Reentrancy.selector, "swap");
        ok(hook.results(1) == KastrelWallet.NotOwner.selector, "withdraw");
        ok(hook.results(2) == KastrelWallet.NotPoolManager.selector, "unlockCallback");
        ok(hook.results(3) == bytes4(keccak256("AlreadyUnlocked()")), "unlock again");
        ok(hook.results(4) == KastrelWallet.Reentrancy.selector, "relayed withdraw");
        ok(hook.results(5) == KastrelWallet.NotOwner.selector, "setCap");
        eq(address(wallet).balance, 9 ether, "only the amount in left");
    }

    function test_a_hook_that_leaves_a_token_synced_does_not_stop_native_sales() public {
        hook.set(AttackHook.Mode.LeaveSynced, PM, wallet, address(kastr));
        vm.prank(owner);
        ok(wallet.swap(address(PM), hooked, true, 1 ether, 1, block.timestamp) > 0.99 ether, "sold");
    }

    function test_native_a_hook_sends_during_a_swap_is_counted_once() public {
        hook.set(AttackHook.Mode.DonateNative, PM, wallet, address(kastr));
        uint256 before = address(wallet).balance;
        vm.recordLogs();
        vm.prank(agent);
        wallet.swap(address(PM), hooked, false, 1 ether, 1, block.timestamp); // KASTR to HYPE
        uint256 gained = address(wallet).balance - before;
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 booked;
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter != address(wallet)) continue;
            if (logs[i].topics[0] == keccak256("NativeReceived(address,uint256)")) booked += abi.decode(logs[i].data, (uint256));
            if (logs[i].topics[0] == keccak256("Swapped(address,address,address,uint256,uint256)")) {
                (, uint256 out) = abi.decode(logs[i].data, (uint256, uint256));
                booked += out;
            }
        }
        eq(booked, gained, "the events add up to what arrived");
    }

    function test_a_fee_on_transfer_token_can_be_bought_and_withdrawn_but_not_sold() public {
        FeeToken fee = new FeeToken();
        fee.mint(address(lp), 1_000_000 ether);
        PoolKey memory key = PoolKey(address(0), address(fee), 3000, 60, address(0));
        PM.initialize(key, ONE);
        fee.setFree(address(lp));
        lp.add(PM, key, 10_000 ether);
        fee.mint(address(wallet), 10 ether);
        vm.prank(owner);
        wallet.swap(address(PM), key, true, 1 ether, 0.9 ether, block.timestamp);
        vm.prank(owner);
        (bool ok1, bytes memory why) = address(wallet).call(abi.encodeCall(KastrelWallet.swap, (address(PM), key, false, 1 ether, 1, block.timestamp)));
        ok(!ok1 && bytes4(why) == bytes4(keccak256("CurrencyNotSettled()")), "sale reverts");
        vm.prank(owner);
        wallet.withdraw(address(fee), thief, 10 ether);
        eq(fee.balanceOf(thief), 9.9 ether, "but it can still be withdrawn");
    }

    function test_the_operator_cannot_reach_owner_functions_through_relay() public {
        bytes memory data = abi.encodeCall(KastrelWallet.withdraw, (address(0), thief, 1 ether));
        vm.prank(agent);
        (bool ok1,) = address(wallet).call(abi.encodeCall(KastrelWallet.relay, (data, block.timestamp + 1, hex"")));
        ok(!ok1, "empty signature");
        vm.prank(agent);
        (ok1,) = address(wallet).call(abi.encodeCall(KastrelWallet.relay, (data, block.timestamp + 1, new bytes(65))));
        ok(!ok1, "zero signature");
    }

    function test_altered_relay_fields_are_refused() public {
        bytes memory data = abi.encodeCall(KastrelWallet.withdraw, (address(0), owner, 1 ether));
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _signed(data, deadline);
        bytes memory other = abi.encodeCall(KastrelWallet.withdraw, (address(0), thief, 1 ether));
        (bool ok1,) = address(wallet).call(abi.encodeCall(KastrelWallet.relay, (other, deadline, sig)));
        ok(!ok1, "other call");
        (ok1,) = address(wallet).call(abi.encodeCall(KastrelWallet.relay, (data, deadline + 1, sig)));
        ok(!ok1, "other deadline");
        wallet.relay(data, deadline, sig);
        eq(owner.balance, 1 ether, "the original works");
    }

    receive() external payable {}
}
