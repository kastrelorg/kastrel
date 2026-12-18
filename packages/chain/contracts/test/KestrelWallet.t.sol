// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IPoolManager, PoolKey} from "../IPoolManager.sol";
import {KestrelWallet} from "../KestrelWallet.sol";
import {KestrelWalletFactory} from "../KestrelWalletFactory.sol";
import {Base, Vm} from "./Base.sol";
import {MockERC20, MockPoolManager, StipendSender} from "./Mocks.sol";

contract KestrelWalletTest is Base {
    uint256 internal constant OWNER_KEY = 0xA11CE;
    address internal owner;
    address internal agent = address(0xA6E47);
    address internal stranger = address(0xBAD);
    address internal guardian = address(this);

    MockPoolManager internal pm;
    MockERC20 internal kstr;
    KestrelWalletFactory internal factory;
    KestrelWallet internal wallet;
    PoolKey internal pool;

    bytes32 internal constant NATIVE_RECEIVED = keccak256("NativeReceived(address,uint256)");

    function setUp() public {
        owner = vm.addr(OWNER_KEY);
        pm = new MockPoolManager();
        kstr = new MockERC20();
        factory = new KestrelWalletFactory(IPoolManager(address(pm)), guardian);
        wallet = KestrelWallet(payable(factory.create(owner)));
        // HYPE (native, currency0) against KSTR, as the launchpad pools on Elysium are laid out
        pool = PoolKey({currency0: address(0), currency1: address(kstr), fee: 0, tickSpacing: 200, hooks: address(0x8680)});
        vm.deal(address(wallet), 10 ether);
        kstr.mint(address(wallet), 1000 ether);
        vm.deal(address(pm), 1000 ether);
        kstr.mint(address(pm), 100_000 ether);
        vm.warp(30 days);
    }

    function _agentOn(uint128 hypeCap) internal {
        vm.prank(owner);
        wallet.setOperator(agent);
        vm.prank(owner);
        wallet.setPool(pool, true);
        vm.prank(owner);
        wallet.setCap(address(0), hypeCap);
    }

    // ---- deposits

    function test_factory_creates_one_wallet_per_owner_at_the_predicted_address() public {
        eq(address(wallet), factory.predict(owner), "predicted address");
        eq(wallet.owner(), owner, "owner");
        eq(address(wallet.factory()), address(factory), "factory");
        vm.expectRevert(KestrelWalletFactory.AlreadyCreated.selector);
        factory.create(owner);
    }

    function test_native_deposit_emits_the_event_the_indexer_credits() public {
        vm.deal(stranger, 1 ether);
        vm.recordLogs();
        vm.prank(stranger);
        (bool sent,) = address(wallet).call{value: 1 ether}("");
        ok(sent, "deposit failed");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        eq(logs.length, 1, "one log");
        ok(logs[0].topics[0] == NATIVE_RECEIVED, "NativeReceived");
        eq(address(uint160(uint256(logs[0].topics[1]))), stranger, "from");
        eq(abi.decode(logs[0].data, (uint256)), 1 ether, "amount");
    }

    function test_a_transfer_with_its_2300_gas_still_lands() public {
        StipendSender s = new StipendSender();
        vm.deal(address(this), 1 ether);
        s.pay{value: 1 ether}(payable(address(wallet)));
        eq(address(wallet).balance, 11 ether, "balance after stipend send");
    }

    // ---- owner

    function test_owner_withdraws_native_and_tokens_anywhere() public {
        vm.prank(owner);
        wallet.withdraw(address(0), stranger, 2 ether);
        eq(stranger.balance, 2 ether, "native out");
        vm.prank(owner);
        wallet.withdraw(address(kstr), stranger, 5 ether);
        eq(kstr.balanceOf(stranger), 5 ether, "token out");
    }

    function test_withdrawing_to_the_wallet_itself_is_refused() public {
        vm.prank(owner);
        vm.expectRevert(KestrelWallet.SelfTransfer.selector);
        wallet.withdraw(address(0), address(wallet), 1 ether);
    }

    function test_a_withdrawal_of_a_token_with_no_code_fails_instead_of_passing() public {
        vm.prank(owner);
        vm.expectRevert(KestrelWallet.TransferFailed.selector);
        wallet.withdraw(address(0xdead), stranger, 1);
    }

    function test_nobody_but_the_owner_moves_funds_or_changes_settings() public {
        _agentOn(1 ether);
        address[2] memory others = [agent, stranger];
        for (uint256 i; i < others.length; i++) {
            vm.prank(others[i]);
            vm.expectRevert(KestrelWallet.NotOwner.selector);
            wallet.withdraw(address(0), others[i], 1 ether);
            vm.prank(others[i]);
            vm.expectRevert(KestrelWallet.NotOwner.selector);
            wallet.setCap(address(0), type(uint128).max);
            vm.prank(others[i]);
            vm.expectRevert(KestrelWallet.NotOwner.selector);
            wallet.setOperator(others[i]);
            vm.prank(others[i]);
            vm.expectRevert(KestrelWallet.NotOwner.selector);
            wallet.setPool(pool, true);
        }
    }

    // ---- operator swaps

    function test_the_agent_cannot_swap_until_the_owner_sets_a_cap() public {
        vm.prank(owner);
        wallet.setOperator(agent);
        vm.prank(owner);
        wallet.setPool(pool, true);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(KestrelWallet.OverDailyCap.selector, 0));
        wallet.swap(pool, true, 1 ether, 1);
    }

    function test_the_agent_swaps_inside_the_cap_and_the_output_stays_in_the_wallet() public {
        _agentOn(3 ether);
        pm.setRate(50e18); // 1 HYPE = 50 KSTR
        vm.prank(agent);
        uint256 out = wallet.swap(pool, true, 2 ether, 99 ether);
        eq(out, 100 ether, "amount out");
        eq(address(wallet).balance, 8 ether, "HYPE left");
        eq(kstr.balanceOf(address(wallet)), 1100 ether, "KSTR in the wallet");
        eq(wallet.capLeft(address(0)), 1 ether, "cap left");
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(KestrelWallet.OverDailyCap.selector, 1 ether));
        wallet.swap(pool, true, 2 ether, 1);
    }

    function test_the_cap_starts_again_each_utc_day() public {
        _agentOn(1 ether);
        vm.prank(agent);
        wallet.swap(pool, true, 1 ether, 1);
        eq(wallet.capLeft(address(0)), 0, "spent today");
        vm.warp(31 days);
        eq(wallet.capLeft(address(0)), 1 ether, "fresh day");
        vm.prank(agent);
        wallet.swap(pool, true, 1 ether, 1);
    }

    function test_swap_proceeds_in_native_are_not_read_as_a_deposit() public {
        _agentOn(0);
        vm.prank(owner);
        wallet.setCap(address(kstr), 100 ether);
        vm.recordLogs();
        vm.prank(agent);
        wallet.swap(pool, false, 100 ether, 1 ether); // KSTR to HYPE at 1:1
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; i++) {
            ok(!(logs[i].emitter == address(wallet) && logs[i].topics[0] == NATIVE_RECEIVED), "proceeds counted as a deposit");
        }
        eq(address(wallet).balance, 110 ether, "HYPE received");
    }

    function test_the_agent_only_uses_pools_the_owner_approved() public {
        _agentOn(1 ether);
        PoolKey memory other = PoolKey({currency0: address(0), currency1: address(kstr), fee: 0, tickSpacing: 200, hooks: address(0xE111)});
        vm.prank(agent);
        vm.expectRevert(KestrelWallet.PoolNotAllowed.selector);
        wallet.swap(other, true, 1 ether, 1);
        vm.prank(owner);
        wallet.setPool(pool, false);
        vm.prank(agent);
        vm.expectRevert(KestrelWallet.PoolNotAllowed.selector);
        wallet.swap(pool, true, 1 ether, 1);
    }

    function test_a_bad_fill_reverts_on_the_minimum_output() public {
        _agentOn(1 ether);
        pm.setSkim(0.5e18);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(KestrelWallet.InsufficientOutput.selector, 0.5 ether, 0.9 ether));
        wallet.swap(pool, true, 1 ether, 0.9 ether);
        vm.prank(agent);
        vm.expectRevert(KestrelWallet.ZeroAmount.selector);
        wallet.swap(pool, true, 1 ether, 0);
    }

    function test_strangers_and_removed_agents_cannot_swap() public {
        _agentOn(1 ether);
        vm.prank(stranger);
        vm.expectRevert(KestrelWallet.NotOperator.selector);
        wallet.swap(pool, true, 1 ether, 1);
        vm.prank(owner);
        wallet.setOperator(address(0));
        vm.prank(agent);
        vm.expectRevert(KestrelWallet.NotOperator.selector);
        wallet.swap(pool, true, 1 ether, 1);
    }

    function test_the_guardian_pauses_agents_but_never_the_owner() public {
        _agentOn(1 ether);
        factory.setPaused(true);
        vm.prank(agent);
        vm.expectRevert(KestrelWallet.OperatorsPaused.selector);
        wallet.swap(pool, true, 1 ether, 1);
        vm.prank(owner);
        wallet.swap(pool, true, 1 ether, 1);
        vm.prank(owner);
        wallet.withdraw(address(0), owner, 1 ether);
        vm.prank(stranger);
        vm.expectRevert(KestrelWalletFactory.NotGuardian.selector);
        factory.setPaused(false);
    }

    function test_the_callback_only_runs_inside_the_wallets_own_swap() public {
        vm.prank(address(pm));
        vm.expectRevert(KestrelWallet.NotPoolManager.selector);
        wallet.unlockCallback(abi.encode(pool, true, uint128(1 ether)));
        vm.prank(stranger);
        vm.expectRevert(KestrelWallet.NotPoolManager.selector);
        wallet.unlockCallback(abi.encode(pool, true, uint128(1 ether)));
    }

    // ---- relayed owner actions

    function _signed(bytes memory data, uint256 deadline, uint256 key) internal view returns (bytes memory) {
        bytes32 digest = wallet.relayDigest(data, wallet.nonce(), deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function test_a_signed_withdrawal_runs_once_from_any_sender() public {
        bytes memory data = abi.encodeCall(KestrelWallet.withdraw, (address(0), owner, 3 ether));
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _signed(data, deadline, OWNER_KEY);
        vm.prank(stranger);
        wallet.relay(data, deadline, sig);
        eq(owner.balance, 3 ether, "withdrawn by signature");
        vm.expectRevert(KestrelWallet.BadSignature.selector);
        wallet.relay(data, deadline, sig);
    }

    function test_relay_refuses_late_or_foreign_signatures() public {
        bytes memory data = abi.encodeCall(KestrelWallet.setOperator, (stranger));
        uint256 deadline = block.timestamp + 1 hours;
        vm.expectRevert(KestrelWallet.BadSignature.selector);
        wallet.relay(data, deadline, _signed(data, deadline, 0xB0B));
        bytes memory sig = _signed(data, deadline, OWNER_KEY);
        vm.warp(deadline + 1);
        vm.expectRevert(KestrelWallet.Expired.selector);
        wallet.relay(data, deadline, sig);
        eq(wallet.operator(), address(0), "operator unchanged");
    }

    receive() external payable {}
}
