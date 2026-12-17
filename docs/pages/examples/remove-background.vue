<script setup lang="ts">
import PjFooter from '@/components/PjFooter.vue'
import PjHeader from '@/components/PjHeader.vue'
import PjRemoveBackgroundExample from '@/components/PjRemoveBackgroundExample.vue'
</script>

<template>
    <div class="flex flex-1 justify-center">
        <div class="w-full lg:w-10/12 xl:w-9/12 xxl:w-7/12 pr-3/12 p-16">
            <PjHeader
                section="Examples"
                title="Remove Background"
                description="Here are some examples of how to use the remove background feature."
            />
            <div class="preflight mb-lg">
                <h3>Preview and Download</h3>
                <p>
                    Choose a portrait to remove the background using <a href="https://huggingface.co/Xenova/modnet" target="_blank">MODNet</a> (Apache 2.0).
                    Selecting an image loads about 26 MB of weights on first use. Processing runs locally with WebGPU or WebAssembly.
                </p>
            </div>
            <PjRemoveBackgroundExample />
            <PjFooter class="mt-lg" />
        </div>
    </div>
</template>

<style lang="scss">
.initial-letter {
    &::first-letter {
        initial-letter: 3;
        margin-right: .75em;
    }
}
</style>
